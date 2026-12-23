/**
 * Lightweight Portal integration into DSH's native "自动化任务" (`dsh-client-ui-schedule`) page.
 *
 * DSH renders the same `TaskDetail` editor in two places: the main "自动化任务" page
 * (`[data-testid="task-manager-page"]`) and the right-Sidebar task tab
 * (`sidebar.right.pane.tab`). Since `dsh-client-ui-schedule` exposes no internal
 * `renderSlot` in either, this module observes the DOM anchors of both and mounts
 * native-themed controls via `ReactDOM.createPortal`.
 *
 *   - Page header → the schedule-wide default model picker (main page only).
 *   - Every `fieldset[class*="taskEditor"]` → a per-task "运行模型" picker. The editor
 *     is the identical component in both surfaces, so it is located from `document`
 *     rather than from inside the page, which is what lets the Sidebar tab get one too.
 *
 * Graceful fallback: The exact same schedule default & per-task overrides are ALSO editable
 * on the plugin's own settings page ("设置 → 默认模型").
 */

import { describeInheritLabels } from './api.js';
import { t, useLocale } from './i18n.js';

const HEADER_MOUNT_ATTR = 'data-dsh-dm-mount';
const HEADER_MOUNT_VAL = 'schedule-header';
const EDITOR_MOUNT_VAL = 'schedule-editor';

/**
 * Inspect React's internal fiber chain starting from a DOM element inside TaskEditor
 * to locate `TaskDetailView`'s `props.task` (or confirm it's a new-task form).
 * Returns:
 *   - `{ mode: 'existing', taskId: string, title?: string, cwd?: string }`
 *   - `{ mode: 'new', draftTitle?: string }`
 *   - `null` if fiber could not be inspected.
 */
function inspectTaskFromFiber(el) {
  if (!el) return null;
  let fiberKey = null;
  for (const key of Object.keys(el)) {
    if (key.startsWith('__reactFiber$') || key.startsWith('__reactInternalInstance$')) {
      fiberKey = key;
      break;
    }
  }
  if (!fiberKey) return null;

  let cur = el[fiberKey];
  let steps = 0;
  let draftTitle;

  while (cur && steps < 40) {
    const props = cur.memoizedProps;
    if (props && typeof props === 'object') {
      if (props.draft && typeof props.draft.title === 'string' && draftTitle === undefined) {
        draftTitle = props.draft.title;
      }
      // TaskDetail / TaskDetailView passes `task` and `hostActions` / `loadHistory`.
      if ('task' in props && ('hostActions' in props || 'loadHistory' in props || 'onDelete' in props)) {
        const task = props.task;
        if (task && typeof task === 'object') {
          const id = task.record?.id ?? task.id;
          if (typeof id === 'string' && id) {
            return {
              mode: 'existing',
              taskId: id,
              title: task.record?.title ?? task.title,
              cwd: task.target?.create?.cwd,
            };
          }
        }
        return { mode: 'new', draftTitle };
      }
    }
    cur = cur.return;
    steps += 1;
  }

  return null;
}

/**
 * Fallback task detection when React fiber is unavailable: match the task's title text
 * against the known schedule catalog. Only the main page exposes a title to match (its
 * selected row), so the right-Sidebar tab has no fallback and relies on the fiber.
 */
function inspectTaskFromDomFallback(scopeEl, schedules) {
  if (!scopeEl || !Array.isArray(schedules) || schedules.length === 0) return null;
  const selectedRow = scopeEl.querySelector('[class*="selectedRow"]');
  if (!selectedRow) return null;
  const titleEl = selectedRow.querySelector('[class*="rowTitle"]') || selectedRow;
  const text = (titleEl.textContent || '').trim();
  if (!text) return null;
  const match = schedules.find((s) => s.title === text);
  if (!match) return null;
  return { mode: 'existing', taskId: match.id, title: match.title, cwd: match.cwd };
}

/** Whether two scans found the same task (or the same new-task form) in an editor. */
function sameTaskInfo(a, b) {
  return a?.mode === b?.mode && a?.taskId === b?.taskId && a?.title === b?.title;
}

export function createSchedulePortalComponent(React, ReactDOM, store, ModelPicker) {
  const h = React.createElement;

  return function SchedulePortalHost() {
    const snap = React.useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
    const locale = useLocale(React);
    const [mounts, setMounts] = React.useState({ headerHost: null, editors: [] });

    // Holds a user-chosen model while composing a brand-new task (before it has a server-assigned ID).
    // Keyed by the editor's host element, because the page's new-task form and a Sidebar
    // tab can be open at the same time and must not share one pending choice.
    const pendingNewRef = React.useRef(new Map());
    const [, forceRender] = React.useState(0);
    const setPendingNewSelection = React.useCallback((host, selection) => {
      if (selection) {
        pendingNewRef.current.set(host, {
          selection,
          knownIds: new Set((store.getSnapshot().schedules || []).map((s) => s.id)),
        });
      } else {
        pendingNewRef.current.delete(host);
      }
      forceRender((n) => n + 1);
    }, []);

    // When a new task is created while pendingNewSelection is set, bind it automatically.
    React.useEffect(() => {
      const pendingByHost = pendingNewRef.current;
      if (pendingByHost.size === 0) return;
      const currentSchedules = snap.schedules || [];
      const currentIds = new Set(currentSchedules.map((s) => s.id));
      for (const [host, pending] of pendingByHost) {
        const created = currentSchedules.filter((s) => s.id && !pending.knownIds.has(s.id));
        if (created.length === 0) continue;
        // Only one form is submitted at a time, so the single new id belongs to this form.
        const newest = created[0];
        const selToApply = pending.selection;
        pendingByHost.delete(host);
        store
          .setScheduleTaskDefault(newest.id, selToApply, { title: newest.title })
          .catch(() => {});
      }
      // Any other open form now knows about this id so it will not claim it later.
      for (const pending of pendingByHost.values()) pending.knownIds = currentIds;
      forceRender((n) => n + 1);
    }, [snap.schedules]);

    React.useEffect(() => {
      if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') return undefined;

      let rafId = 0;
      // Reuse the same host div for a given editor across scans so React keeps its portal
      // (and its pending new-task choice) stable instead of remounting on every mutation.
      const editorHosts = new WeakMap();
      // Stable React keys per host: the page and the Sidebar tab can show the same task at once.
      const hostKeys = new WeakMap();
      let nextHostKey = 0;

      function scan() {
        rafId = 0;
        const pageEl = document.querySelector('[data-testid="task-manager-page"]');

        // 1. Page header mount (schedule-wide default) — main page only.
        let headerHost = null;
        if (pageEl) {
          const headingEl = pageEl.querySelector('[class*="pageHeading"]');
          if (headingEl) {
            headerHost = headingEl.querySelector(`[${HEADER_MOUNT_ATTR}="${HEADER_MOUNT_VAL}"]`);
            if (!headerHost) {
              headerHost = document.createElement('div');
              headerHost.setAttribute(HEADER_MOUNT_ATTR, HEADER_MOUNT_VAL);
              headerHost.style.display = 'inline-flex';
              headerHost.style.alignItems = 'center';
              headerHost.style.marginLeft = 'auto';
              headingEl.appendChild(headerHost);
            }
          }
        }

        // 2. Every TaskEditor — the main page's detail column AND the right-Sidebar task tab
        //    render the same fieldset, so locate them from `document`, not from the page.
        const editors = [];
        const editorEls = document.querySelectorAll('fieldset[class*="taskEditor"]');
        for (const editorEl of editorEls) {
          let editorHost = editorHosts.get(editorEl);
          if (!editorHost || !editorHost.isConnected) {
            editorHost = document.createElement('div');
            editorHost.setAttribute(HEADER_MOUNT_ATTR, EDITOR_MOUNT_VAL);
            editorHosts.set(editorEl, editorHost);
            hostKeys.set(editorHost, nextHostKey++);
            editorEl.appendChild(editorHost);
          }
          const taskInfo =
            inspectTaskFromFiber(editorEl) ||
            // Only the page's own editor can be matched through its selected list row.
            (editorEl.closest('[data-testid="task-manager-page"]')
              ? inspectTaskFromDomFallback(pageEl, store.getSnapshot().schedules)
              : null);
          if (taskInfo) editors.push({ host: editorHost, key: hostKeys.get(editorHost), taskInfo });
        }

        // Forget a new-task choice whose form was closed without creating the task.
        const liveHosts = new Set(editors.map((e) => e.host));
        for (const host of pendingNewRef.current.keys()) {
          if (!liveHosts.has(host)) pendingNewRef.current.delete(host);
        }

        // Ensure store is loaded once a schedule surface is on screen.
        if (headerHost || editors.length > 0) {
          if (store.getSnapshot().status === 'idle') {
            store.load(true).catch(() => {});
          }
        }

        setMounts((prev) => {
          const sameEditors =
            prev.editors.length === editors.length &&
            prev.editors.every((e, i) => e.host === editors[i].host && sameTaskInfo(e.taskInfo, editors[i].taskInfo));
          if (prev.headerHost === headerHost && sameEditors) {
            return prev;
          }
          return { headerHost, editors };
        });
      }

      function scheduleScan() {
        if (!rafId) {
          rafId = window.requestAnimationFrame(scan);
        }
      }

      const observer = new MutationObserver(scheduleScan);
      observer.observe(document.body, { childList: true, subtree: true });
      scheduleScan();

      return () => {
        observer.disconnect();
        if (rafId) window.cancelAnimationFrame(rafId);
        // Clean up any mount containers we created.
        document
          .querySelectorAll(`[${HEADER_MOUNT_ATTR}="${HEADER_MOUNT_VAL}"], [${HEADER_MOUNT_ATTR}="${EDITOR_MOUNT_VAL}"]`)
          .forEach((node) => node.remove());
      };
    }, []);

    const groups = snap.catalog?.groups || [];
    const scheduleDefSel = snap.config.scheduleDefault?.selection ?? null;

    const inherit = describeInheritLabels(snap, locale);
    const portals = [];

    // Portal 1: Schedule page header — Schedule Global Default Model
    if (mounts.headerHost) {
      portals.push(
        ReactDOM.createPortal(
          h(
            'div',
            { className: 'dsh-dm-sched-header' },
            h('span', { style: { fontWeight: 500 } }, t('scheduleDefaultModel', undefined, locale)),
            h(ModelPicker, {
              value: scheduleDefSel,
              groups,
              compact: true,
              inheritLabel: inherit.scheduleDefault,
              disabled: snap.savingKey === 'schedule-default',
              onChange: (nextSel) => {
                store.setScheduleDefault(nextSel).catch(() => {});
              },
            }),
          ),
          mounts.headerHost,
          'sched-header-portal',
        ),
      );
    }

    // Portal 2: Every TaskEditor — per-task model override. One on the main page's detail
    // column and one in the right-Sidebar task tab; both are the same native editor.
    for (const { host, taskInfo, key } of mounts.editors) {
      const isExisting = taskInfo.mode === 'existing' && Boolean(taskInfo.taskId);
      const taskId = taskInfo.taskId;
      const taskSelection = isExisting
        ? snap.config.schedules?.[taskId]?.selection ?? null
        : pendingNewRef.current.get(host)?.selection ?? null;

      portals.push(
        ReactDOM.createPortal(
          h(
            'div',
            {
              className: 'dsh-dm-sched-editor-field',
              onClick: (e) => e.stopPropagation(),
            },
            h(
              'div',
              { className: 'dsh-dm-sched-editor-head' },
              h('span', null, t('runModel', undefined, locale)),
            ),
            h(ModelPicker, {
              value: taskSelection,
              groups,
              inheritLabel: inherit.scheduleTask,
              disabled: isExisting && snap.savingKey === `schedule:${taskId}`,
              onChange: (nextSel) => {
                if (isExisting) {
                  store
                    .setScheduleTaskDefault(taskId, nextSel, { title: taskInfo.title })
                    .catch(() => {});
                } else {
                  setPendingNewSelection(host, nextSel);
                }
              },
            }),
            h(
              'div',
              { className: 'dsh-dm-hint' },
              isExisting
                ? t('scheduleExistingHint', undefined, locale)
                : t('scheduleNewHint', undefined, locale),
            ),
          ),
          host,
          key,
        ),
      );
    }

    return portals.length > 0 ? h(React.Fragment, null, ...portals) : null;
  };
}
