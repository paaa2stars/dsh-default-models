/**
 * Workspace menu entry: a 「默认模型」 row opening a cascading 默认模型 › 模型 › 思考强度 menu.
 *
 * DSH menus draw a single submenu level: a row nested one level deeper renders as a plain row
 * that does nothing when clicked. The entry therefore sits in the `contextMenu.content` slot
 * and draws its own levels. Each level is a fixed-position panel that stays a DOM descendant
 * of the host menu, which then treats a click inside it as a click inside itself. Panels and
 * rows come from the shared menu primitives, so a level reads like a native submenu card, and
 * CSS anchor positioning keeps it beside the row that opened it.
 */

import { formatSelectionShort } from './api.js';
import { t, useLocale } from './i18n.js';
import { openDefaultModelsSettings } from './settings-link.js';

/** The pointer may cross the gap between a row and its panel this long before the panel closes. */
const LEAVE_GRACE_MS = 200;

/** Marks a row with the id of the panel that lists it, so a panel finds its own rows. */
const ROW_ATTR = 'data-dsh-dm-casc-row';

const PANEL_CLASS = 'dsh-dm-casc-panel';
const ROWS_ATTR = 'data-dsh-dm-casc-rows';

/** Hover opens a level only for a pointer that can hover. */
function hoverAllowed(event) {
  return event.pointerType !== 'touch' && window.matchMedia('(any-hover: hover)').matches;
}

function focusWithoutScroll(element) {
  element?.focus({ preventScroll: true });
}

/**
 * Describe the rows of the 「默认模型」 menu for one workspace.
 *
 * A model with reasoning efforts is a row that opens them, led by the model's default
 * reasoning effort; a model without them is picked outright.
 *
 * @param {{ catalog?: { groups?: any[] }, config: any, workspaces: any[] }} snap - Client store snapshot.
 * @param {{ workspaceId: string, displayTitle?: string }} target
 */
export function buildWorkspaceCascade(snap, { workspaceId, displayTitle }, locale) {
  const groups = snap.catalog?.groups || [];
  const currentEntry = snap.config.workspaces?.[workspaceId];
  const currentSel = currentEntry?.selection ?? null;
  const wsMeta = snap.workspaces.find((w) => w.id === workspaceId);
  const meta = {
    path: wsMeta?.path ?? currentEntry?.path,
    title: displayTitle || wsMeta?.title || currentEntry?.title || workspaceId,
  };

  const models = [];
  for (const group of groups) {
    for (const model of group.models || []) models.push({ group, model });
  }

  // Name a provider only when two of them offer a model with the same name.
  const nameCount = new Map();
  for (const { model } of models) {
    const name = model.name || model.id;
    nameCount.set(name, (nameCount.get(name) || 0) + 1);
  }

  const rows = [
    { key: 'inherit', label: t('followGlobalDefault', undefined, locale), selected: currentSel === null, selection: null },
  ];
  let previousProvider = null;
  for (const { group, model } of models) {
    const current = currentSel?.provider === group.id && currentSel.model === model.id;
    let label = model.name || model.id;
    if (nameCount.get(label) > 1) label += ` (${group.name || group.id})`;
    const selection = { provider: group.id, model: model.id };
    const efforts = Array.isArray(model.reasoning?.efforts) ? model.reasoning.efforts : [];
    rows.push({
      key: JSON.stringify([group.id, model.id]),
      label,
      selected: current,
      selection,
      // Each provider starts its own block.
      separatorBefore: group.id !== previousProvider,
      ...(efforts.length === 0
        ? {}
        : {
            efforts: [
              {
                key: 'default',
                label: t('defaultReasoningEffort', undefined, locale),
                selected: current && !currentSel.reasoningEffort,
                selection,
              },
              ...efforts.map((effort) => ({
                key: effort.id,
                label: effort.name || effort.id,
                selected: current && currentSel.reasoningEffort === effort.id,
                selection: { ...selection, reasoningEffort: effort.id },
              })),
            ],
          }),
    });
    previousProvider = group.id;
  }
  rows.push({ key: 'settings', label: t('openInSettings', undefined, locale), separatorBefore: true, settings: true });

  return {
    meta,
    rows,
    summary: t(
      'workspaceMenuSummary',
      { current: currentSel ? formatSelectionShort(currentSel, groups) : '' },
      locale,
    ),
  };
}

/**
 * Build the 「默认模型」 menu row.
 *
 * @param {any} React
 * @param {{ MenuItemButton: any, MenuSurface: any }} Primitives - `@deepseek-ai/dsh-client-ui-primitives/client`.
 * @param {any} store - Client store.
 * @param {{ notify: (text: string) => void, openSettings: () => void }} services
 *   Feedback outside the menu, and the way to its settings page.
 */
export function createWorkspaceMenuEntry(React, Primitives, store, services) {
  const h = React.createElement;
  const { MenuItemButton, MenuSurface } = Primitives;

  const svg = (props, ...children) =>
    h(
      'svg',
      { width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true', ...props },
      ...children,
    );
  const entryIcon = svg(
    { stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round' },
    h('circle', { cx: 8, cy: 8, r: 5.5 }),
    h('circle', { cx: 8, cy: 8, r: 2 }),
  );
  // Same artwork and one-pixel stroke as the check of a native selected menu row.
  const checkIcon = svg(
    { stroke: 'currentColor', strokeWidth: 1, style: { color: 'var(--dsw-alias-label-primary, inherit)' } },
    h('path', {
      d: 'M2.25 8.5L5.49732 11.7473C5.90519 12.1552 6.57263 12.1344 6.95426 11.7018L13.75 4',
    }),
  );
  // Keeps every row's label in one icon column, selected or not.
  const blankIcon = svg();
  /** A unique name usable in a CSS anchor name and an attribute selector. */
  const useAnchorId = () => React.useId().replace(/[^\w-]/g, '');

  /** Close `close` a moment after the pointer leaves, unless it comes back first. */
  function useLeaveGrace(close) {
    const timer = React.useRef(undefined);
    const closeRef = React.useRef(close);
    closeRef.current = close;
    const cancel = React.useCallback(() => {
      clearTimeout(timer.current);
      timer.current = undefined;
    }, []);
    const arm = React.useCallback(() => {
      cancel();
      timer.current = setTimeout(() => {
        timer.current = undefined;
        closeRef.current();
      }, LEAVE_GRACE_MS);
    }, [cancel]);
    React.useEffect(() => cancel, [cancel]);
    return { arm, cancel };
  }

  /**
   * One row of a level that has a next level, and the panel of that level.
   *
   * @param {any} props
   * @param {{ key: string, label: string, selected?: boolean, separatorBefore?: boolean, efforts?: any[] }} props.row
   * @param {string | null} props.panelId - Id of the panel listing this row; null for the menu entry.
   * @param {number} props.level - 0 for the menu entry, then 1, 2, …
   * @param {boolean} props.open
   * @param {() => void} props.onOpen
   * @param {() => void} props.onClose
   * @param {(row: any) => void} props.onPick - A row without a next level was picked.
   * @param {(part: 'button' | 'panel', element: Element | null) => void} [props.register]
   *   Hands this row's button and panel to the panel that lists it.
   * @param {boolean} [props.dismissOnOutside] - Also close when the pointer or focus moves elsewhere.
   */
  function CascadeItem({ row, panelId, level, open, onOpen, onClose, onPick, register, dismissOnOutside }) {
    const buttonRef = React.useRef(null);
    const panelRef = React.useRef(null);
    // The next level was asked for by a click or ArrowRight: move focus into it.
    const enterNext = React.useRef(false);
    const anchorName = `--dsh-dm-casc-${useAnchorId()}`;
    const grace = useLeaveGrace(onClose);
    const closeRef = React.useRef(onClose);
    closeRef.current = onClose;
    const openRef = React.useRef(open);
    openRef.current = open;
    const openLevelRef = React.useRef(onOpen);
    openLevelRef.current = onOpen;

    // The menu entry also closes when the pointer or focus moves to another row of the host
    // menu, or when that menu scrolls.
    React.useEffect(() => {
      if (!dismissOnOutside || !open) return undefined;
      const inside = (node) =>
        buttonRef.current?.contains(node) === true || panelRef.current?.contains(node) === true;
      const onMove = (event) => {
        if (!inside(event.target)) closeRef.current();
      };
      document.addEventListener('pointerover', onMove);
      document.addEventListener('focusin', onMove);
      document.addEventListener('scroll', onMove, true);
      return () => {
        document.removeEventListener('pointerover', onMove);
        document.removeEventListener('focusin', onMove);
        document.removeEventListener('scroll', onMove, true);
      };
    }, [dismissOnOutside, open]);

    const show = (enter) => {
      grace.cancel();
      enterNext.current = enter;
      onOpen();
    };
    const back = () => {
      grace.cancel();
      onClose();
      focusWithoutScroll(buttonRef.current);
    };

    return h(
      React.Fragment,
      null,
      h(MenuItemButton, {
        ref: (element) => {
          buttonRef.current = element;
          register?.('button', element);
        },
        icon: level === 0 ? entryIcon : level === 1 ? (row.selected ? checkIcon : blankIcon) : undefined,
        separatorBefore: row.separatorBefore,
        'aria-haspopup': 'menu',
        'aria-expanded': open,
        [ROW_ATTR]: panelId,
        style: { anchorName },
        // Focusing this row by keyboard already shows its level, as a native submenu does.
        onFocus: () => {
          if (!openRef.current) openLevelRef.current();
        },
        wrapperProps: {
          onPointerEnter: (event) => {
            if (hoverAllowed(event)) show(false);
          },
          onPointerLeave: (event) => {
            if (hoverAllowed(event)) grace.arm();
          },
        },
        onSelect: () => {
          // A click asks for the level and goes into it; clicking the row of an open level goes into it too.
          if (panelRef.current) focusWithoutScroll(panelRef.current.querySelector('button:not(:disabled)'));
          else show(true);
        },
      }, row.label),
      open
        ? h(CascadePanel, {
            row,
            level: level + 1,
            anchorName,
            enter: enterNext.current,
            onEntered: () => {
              enterNext.current = false;
            },
            onPick,
            register,
            panelRef,
            onEnterPanel: grace.cancel,
            onLeavePanel: grace.arm,
            onBack: back,
          })
        : null,
    );
  }

  /**
   * One level of the cascade: a native-looking card beside the row that opened it.
   *
   * @param {any} props
   * @param {{ label: string, efforts: any[] }} props.row - The row that opened the level and the rows it lists.
   * @param {number} props.level - 1 for the level under the menu entry, 2 under a model row.
   * @param {string} props.anchorName - CSS anchor name of the row that opened the level.
   * @param {boolean} props.enter - Move focus to the first row once the card can take it.
   */
  function CascadePanel({ row, level, anchorName, enter, onEntered, onPick, register, panelRef, onEnterPanel, onLeavePanel, onBack }) {
    const surfaceRef = React.useRef(null);
    const rowsRef = React.useRef(null);
    const panelId = useAnchorId();
    const [expandedKey, setExpandedKey] = React.useState(null);
    const [measured, setMeasured] = React.useState(false);
    const items = React.useRef(new Map());

    const ownButtons = () =>
      Array.from(rowsRef.current?.querySelectorAll(`[${ROW_ATTR}="${panelId}"]:not(:disabled)`) ?? []);
    const registerItem = (key, part, element) => {
      const item = items.current.get(key) ?? {};
      if (element) items.current.set(key, { ...item, [part]: element });
      else if (item[part]) items.current.set(key, { ...item, [part]: null });
    };

    /** Close the level opened from this one, returning focus to its row when it was in there. */
    const collapse = () => {
      const item = expandedKey === null ? undefined : items.current.get(expandedKey);
      if (item?.panel?.contains(document.activeElement)) focusWithoutScroll(item.button);
      setExpandedKey(null);
    };
    // Hovering or focusing another row of this level closes the level opened from it.
    const collapseFrom = (event) => {
      const button =
        event.target instanceof Element ? event.target.closest(`[${ROW_ATTR}="${panelId}"]`) : null;
      if (button === null || button.getAttribute('aria-haspopup') === 'menu') return;
      collapse();
    };
    const onKeyDown = (event) => {
      if (event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey) return;
      const buttons = ownButtons();
      const index = buttons.indexOf(document.activeElement);
      // Focus inside the level opened from this one is left to that level.
      if (index < 0) return;
      const target = {
        ArrowDown: (index + 1) % buttons.length,
        ArrowUp: (index - 1 + buttons.length) % buttons.length,
        Home: 0,
        End: buttons.length - 1,
      }[event.key];
      if (target !== undefined) {
        event.preventDefault();
        event.stopPropagation();
        focusWithoutScroll(buttons[target]);
        return;
      }
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        event.stopPropagation();
        onBack();
        return;
      }
      if (event.key === 'ArrowRight' && buttons[index].getAttribute('aria-haspopup') === 'menu') {
        event.preventDefault();
        event.stopPropagation();
        buttons[index].click();
      }
    };

    // The card moves up when it would not fit below its row, which takes its own height.
    React.useLayoutEffect(() => {
      const surface = surfaceRef.current;
      const measure = () => surface.style.setProperty('--dsh-dm-casc-height', `${surface.offsetHeight}px`);
      measure();
      setMeasured(true);
      if (typeof ResizeObserver !== 'function') return undefined;
      const observer = new ResizeObserver(measure);
      observer.observe(surface);
      return () => observer.disconnect();
    }, []);

    // A hidden element cannot take focus, so wait for the measurement that reveals the card.
    React.useLayoutEffect(() => {
      if (!enter || !measured) return;
      focusWithoutScroll(ownButtons()[0]);
      onEntered();
    }, [enter, measured]);

    return h(MenuSurface, {
      ref: (element) => {
        surfaceRef.current = element;
        if (panelRef) panelRef.current = element;
        register?.('panel', element);
      },
      role: 'menu',
      'aria-label': row.label,
      className: PANEL_CLASS,
      // Hidden until its height is known, so it never shows in place before moving up.
      style: { positionAnchor: anchorName, ...(measured ? {} : { visibility: 'hidden' }) },
      phase: 'enter',
      onPointerEnter: (event) => {
        if (hoverAllowed(event)) onEnterPanel();
      },
      onPointerLeave: (event) => {
        if (hoverAllowed(event)) onLeavePanel();
      },
      onPointerOver: collapseFrom,
      onFocus: collapseFrom,
      // A row scrolled out of sight must not keep its level open beside the card.
      onScroll: (event) => {
        if (event.target === rowsRef.current) collapse();
      },
      onKeyDown,
    },
    h('div', { ref: rowsRef, [ROWS_ATTR]: '' },
      row.efforts.map((child) => child.efforts?.length
        ? h(CascadeItem, {
            key: child.key,
            row: child,
            panelId,
            level,
            open: expandedKey === child.key,
            onOpen: () => setExpandedKey(child.key),
            onClose: () => setExpandedKey((current) => (current === child.key ? null : current)),
            onPick,
            register: (part, element) => registerItem(child.key, part, element),
          })
        : h(MenuItemButton, {
            key: child.key,
            ref: (element) => registerItem(child.key, 'button', element),
            [ROW_ATTR]: panelId,
            icon: level === 1 ? (child.selected ? checkIcon : blankIcon) : undefined,
            separatorBefore: child.separatorBefore,
            // Under the menu entry a row shows its check in the icon column, like a model row.
            selected: level > 1 && child.selected,
            onSelect: () => onPick(child),
          }, child.label))));
  }

  return function WorkspaceDefaultModelRow({ target, dismiss }) {
    const snap = React.useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
    const locale = useLocale(React);
    const status = snap.status;
    const [open, setOpen] = React.useState(false);

    React.useEffect(() => {
      if (status === 'idle') store.load(true).catch(() => {});
    }, [status]);

    const value = target?.value ?? {};
    const workspaceId = value.workspaceId;
    const { meta, rows, summary } = buildWorkspaceCascade(
      snap,
      {
        workspaceId,
        displayTitle: value.displayTitle,
      },
      locale,
    );

    const pick = (row) => {
      // The menu closes on the pick, as it does for a native row; a failed save is reported afterwards.
      dismiss();
      if (row.settings) {
        // The settings page shows this workspace's row once it is open.
        if (services.openSettings()) store.requestReveal(workspaceId);
        else services.notify(t('openSettingsFailed', undefined, locale));
        return;
      }
      store.setWorkspaceDefault(workspaceId, row.selection, meta).catch(() => {
        services.notify(t('workspaceSaveFailed', undefined, locale));
      });
    };

    return h(CascadeItem, {
      row: { key: 'entry', label: summary, separatorBefore: true, efforts: rows },
      panelId: null,
      level: 0,
      open,
      onOpen: () => setOpen(true),
      onClose: () => setOpen(false),
      onPick: pick,
      dismissOnOutside: true,
    });
  };
}

/**
 * Add the 「默认模型」 row to the Workspace `...` / right-click menu.
 *
 * @param {any} ctx - Client context.
 * @param {any} store - Client store.
 * @param {any} React
 * @param {{ MenuItemButton: any, MenuSurface: any }} Primitives - `@deepseek-ai/dsh-client-ui-primitives/client`.
 */
export function mountWorkspaceMenu(ctx, store, React, Primitives) {
  ctx.inject(['contextMenus'], (scope) => {
    const WorkspaceDefaultModelRow = createWorkspaceMenuEntry(React, Primitives, store, {
      notify: (text) => scope.contextMenus.notify(text),
      openSettings: () => openDefaultModelsSettings(scope),
    });
    scope.inject(['slots'], (slotScope) => {
      slotScope.slots.inject('contextMenu.content', () =>
        slotScope.slots.register(
          { name: 'contextMenu.content', key: 'workspace' },
          WorkspaceDefaultModelRow,
        ),
      );
    });
  });
}
