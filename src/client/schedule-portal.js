/**
 * Lightweight Portal integration into DSH's native "自动化任务" (`dsh-client-ui-schedule`) page.
 *
 * Since `dsh-client-ui-schedule` currently exposes no internal `renderSlot` inside
 * `[data-testid="task-manager-page"]` or `TaskEditor`, this module observes those two DOM
 * anchors and mounts native-themed controls via `ReactDOM.createPortal`.
 *
 * Graceful fallback: The exact same schedule default & per-task overrides are ALSO editable
 * inside the official `settings.models.footer` slot ("设置 → 模型").
 */

import { formatSelection } from './api.js';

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
 * Fallback task detection when React fiber is unavailable: match the selected row's text
 * against the known schedule catalog.
 */
function inspectTaskFromDomFallback(pageEl, schedules) {
  if (!pageEl || !Array.isArray(schedules) || schedules.length === 0) return null;
  const selectedRow = pageEl.querySelector('[class*="selectedRow"]');
  if (!selectedRow) return null;
  const titleEl = selectedRow.querySelector('[class*="rowTitle"]') || selectedRow;
  const text = (titleEl.textContent || '').trim();
  if (!text) return null;
  const match = schedules.find((s) => s.title === text);
  if (!match) return null;
  return { mode: 'existing', taskId: match.id, title: match.title, cwd: match.cwd };
}

export function createSchedulePortalComponent(React, ReactDOM, store, ModelPicker) {
  const h = React.createElement;

  return function SchedulePortalHost() {
    const snap = React.useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
    const [mounts, setMounts] = React.useState({
      headerHost: null,
      editorHost: null,
      taskInfo: null,
    });

    // Holds a user-chosen model while composing a brand-new task (before it has a server-assigned ID).
    const pendingNewRef = React.useRef({ selection: null, knownIds: new Set() });
    const [pendingNewSelection, setPendingNewSelection] = React.useState(null);

    // When a new task is created while pendingNewSelection is set, bind it automatically.
    React.useEffect(() => {
      const pending = pendingNewRef.current;
      if (!pending.selection) return;
      const currentSchedules = snap.schedules || [];
      const created = currentSchedules.filter((s) => s.id && !pending.knownIds.has(s.id));
      if (created.length > 0) {
        const newest = created[0];
        const selToApply = pending.selection;
        pending.selection = null;
        pending.knownIds = new Set(currentSchedules.map((s) => s.id));
        setPendingNewSelection(null);
        store
          .setScheduleTaskDefault(newest.id, selToApply, { title: newest.title })
          .catch(() => {});
      }
    }, [snap.schedules]);

    React.useEffect(() => {
      if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') return undefined;

      let rafId = 0;

      function scan() {
        rafId = 0;
        const pageEl = document.querySelector('[data-testid="task-manager-page"]');
        if (!pageEl) {
          setMounts((prev) =>
            prev.headerHost || prev.editorHost || prev.taskInfo
              ? { headerHost: null, editorHost: null, taskInfo: null }
              : prev,
          );
          return;
        }

        // Ensure store is loaded once user opens the Schedule page.
        if (store.getSnapshot().status === 'idle') {
          store.load(true).catch(() => {});
        }

        // 1. Header mount next to pageHeading
        let headerHost = null;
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

        // 2. TaskEditor mount inside fieldset[class*="taskEditor"]
        let editorHost = null;
        let taskInfo = null;
        const editorEl = pageEl.querySelector('fieldset[class*="taskEditor"]');
        if (editorEl) {
          editorHost = editorEl.querySelector(`[${HEADER_MOUNT_ATTR}="${EDITOR_MOUNT_VAL}"]`);
          if (!editorHost) {
            editorHost = document.createElement('div');
            editorHost.setAttribute(HEADER_MOUNT_ATTR, EDITOR_MOUNT_VAL);
            editorEl.appendChild(editorHost);
          }
          taskInfo =
            inspectTaskFromFiber(editorEl) ||
            inspectTaskFromDomFallback(pageEl, store.getSnapshot().schedules);
        }

        setMounts((prev) => {
          const sameTask =
            prev.taskInfo?.mode === taskInfo?.mode &&
            prev.taskInfo?.taskId === taskInfo?.taskId &&
            prev.taskInfo?.title === taskInfo?.title;
          if (prev.headerHost === headerHost && prev.editorHost === editorHost && sameTask) {
            return prev;
          }
          return { headerHost, editorHost, taskInfo };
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

    const portals = [];

    // Portal 1: Schedule page header — Schedule Global Default Model
    if (mounts.headerHost) {
      const fallbackText =
        snap.config.globalDefault?.enabled && snap.config.globalDefault?.selection
          ? `跟随工作区 / 全局（${formatSelection(snap.config.globalDefault.selection, groups)}）`
          : '跟随工作区 / 全局默认';

      portals.push(
        ReactDOM.createPortal(
          h(
            'div',
            { className: 'dsh-dm-sched-header' },
            h('span', { style: { fontWeight: 500 } }, '定时任务默认模型'),
            h(ModelPicker, {
              value: scheduleDefSel,
              groups,
              compact: true,
              inheritLabel: fallbackText,
              disabled: snap.saving,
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

    // Portal 2: TaskEditor — Per-Task Model Override
    if (mounts.editorHost && mounts.taskInfo) {
      const isExisting = mounts.taskInfo.mode === 'existing' && Boolean(mounts.taskInfo.taskId);
      const taskId = mounts.taskInfo.taskId;
      const taskSelection = isExisting
        ? snap.config.schedules?.[taskId]?.selection ?? null
        : pendingNewSelection;

      const inheritDesc = scheduleDefSel
        ? `跟随定时默认（${formatSelection(scheduleDefSel, groups)}）`
        : snap.config.globalDefault?.enabled && snap.config.globalDefault?.selection
          ? `跟随工作区 / 全局（${formatSelection(snap.config.globalDefault.selection, groups)}）`
          : '跟随定时默认 / 工作区默认';

      portals.push(
        ReactDOM.createPortal(
          h(
            'div',
            {
              className: 'dsh-dm-sched-editor-field',
              // Keep interactive even if native editor marks itself held while running? No, respect normal UX.
              onClick: (e) => e.stopPropagation(),
            },
            h(
              'div',
              { className: 'dsh-dm-sched-editor-head' },
              h('span', null, '运行模型'),
              h(
                'span',
                { className: `dsh-dm-badge ${taskSelection ? 'dsh-dm-badge-active' : ''}` },
                taskSelection ? '专属覆写' : scheduleDefSel ? '继承定时默认' : '继承工作区 / 全局',
              ),
            ),
            h(ModelPicker, {
              value: taskSelection,
              groups,
              inheritLabel: inheritDesc,
              disabled: snap.saving,
              onChange: (nextSel) => {
                if (isExisting) {
                  store
                    .setScheduleTaskDefault(taskId, nextSel, { title: mounts.taskInfo.title })
                    .catch(() => {});
                } else {
                  pendingNewRef.current = {
                    selection: nextSel,
                    knownIds: new Set((store.getSnapshot().schedules || []).map((s) => s.id)),
                  };
                  setPendingNewSelection(nextSel);
                }
              },
            }),
            h(
              'div',
              { className: 'dsh-dm-hint' },
              isExisting
                ? '即时生效，无需点下方任务保存按钮；触发该定时任务时自动切换至此处指定的模型。'
                : '新建任务保存后将自动绑定此处选择的运行模型。',
            ),
          ),
          mounts.editorHost,
          `sched-editor-portal-${isExisting ? taskId : 'new'}`,
        ),
      );
    }

    return portals.length > 0 ? h(React.Fragment, null, ...portals) : null;
  };
}
