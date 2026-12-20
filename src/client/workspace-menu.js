/**
 * Workspace dropdown / context menu integration using DSH's official
 * `ctx.contextMenus.register({ target: 'workspace', ... })` API.
 *
 * DSH menus render a single submenu level, so the 「默认模型」 submenu cannot nest
 * a reasoning-effort list under each model. It lists one row per model (meaning
 * the model's default reasoning effort) directly followed by one row per explicit
 * effort, so a single pick saves the model and its reasoning effort together.
 */

import { formatSelectionShort } from './api.js';

/** Row marks drawn through the keyed `contextMenu.icon` slot. */
const ICON = {
  root: 'default-models.icon',
  check: 'default-models.check',
  dot: 'default-models.dot',
  blank: 'default-models.blank',
};

/**
 * Once the fully expanded submenu would exceed this many rows, every model keeps
 * a single row and only the workspace's current model lists its reasoning efforts.
 */
const EXPAND_ALL_MAX_ROWS = 60;

const FAILURE_LABEL = '设置工作区默认模型失败';

/** Menu ids must be unique within the contribution; a JSON tuple cannot collide. */
function pickId(provider, model, effort) {
  return JSON.stringify([provider, model, effort ?? null]);
}

function registerMenuIcons(slotScope, React) {
  if (!React) return;
  const h = React.createElement;
  const svg = (props, ...children) =>
    h(
      'svg',
      { width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true', ...props },
      ...children,
    );
  const marks = {
    [ICON.root]: () =>
      svg(
        { stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round' },
        h('circle', { cx: 8, cy: 8, r: 5.5 }),
        h('circle', { cx: 8, cy: 8, r: 2 }),
      ),
    // Same artwork and one-pixel stroke as the check of a native selected menu row.
    [ICON.check]: () =>
      svg(
        { stroke: 'currentColor', strokeWidth: 1, style: { color: 'var(--dsw-alias-label-primary, inherit)' } },
        h('path', {
          d: 'M2.25 8.5L5.49732 11.7473C5.90519 12.1552 6.57263 12.1344 6.95426 11.7018L13.75 4',
        }),
      ),
    // Marks a row as one reasoning effort of the model row right above it.
    [ICON.dot]: () => svg({}, h('circle', { cx: 8, cy: 8, r: 2, fill: 'currentColor' })),
    // Keeps every label in one icon column, whether or not the row is selected.
    [ICON.blank]: () => svg({}),
  };
  for (const [key, render] of Object.entries(marks)) {
    slotScope.effect(() =>
      slotScope.slots.register({ name: 'contextMenu.icon', key }, function DefaultModelsMenuMark() {
        return render();
      }),
    );
  }
}

/**
 * Describe the model rows of the 「默认模型」 submenu.
 *
 * @param {Array<{ id: string, name?: string, models?: any[] }>} groups - Catalog order.
 * @param {{ provider: string, model: string, reasoningEffort?: string } | null} currentSel
 * @returns {Array<{ id: string, label: string, icon: { key: string }, separatorBefore?: boolean, selection: object }>}
 */
function buildModelRows(groups, currentSel) {
  const effortsOf = (model) =>
    Array.isArray(model?.reasoning?.efforts) ? model.reasoning.efforts : [];
  const isCurrent = ({ group, model }) =>
    currentSel?.provider === group.id && currentSel?.model === model.id;

  const models = [];
  for (const group of groups) {
    for (const model of group.models || []) models.push({ group, model });
  }
  const expandedRows = models.reduce((sum, { model }) => sum + 1 + effortsOf(model).length, 0);
  const expandAll = expandedRows <= EXPAND_ALL_MAX_ROWS;

  // The current model leads so its efforts are in view without scrolling.
  const ordered = [...models.filter(isCurrent), ...models.filter((entry) => !isCurrent(entry))];

  // Name a provider only when two of them offer a model with the same name.
  const nameCount = new Map();
  for (const { model } of models) {
    const name = model.name || model.id;
    nameCount.set(name, (nameCount.get(name) || 0) + 1);
  }

  const rows = [];
  let previousWasModelOnly = false;
  for (const entry of ordered) {
    const { group, model } = entry;
    const selection = { provider: group.id, model: model.id };
    const current = isCurrent(entry);
    const efforts = expandAll || current ? effortsOf(model) : [];
    const effort = current ? currentSel.reasoningEffort : undefined;

    let label = model.name || model.id;
    if (nameCount.get(label) > 1) label += ` (${group.name || group.id})`;

    // Models that list no effort share one undivided block; a model that lists
    // efforts opens its own block, separated from the one before it.
    const modelOnly = efforts.length === 0;
    rows.push({
      id: pickId(group.id, model.id),
      label,
      icon: { key: current && !effort ? ICON.check : ICON.blank },
      ...(modelOnly && previousWasModelOnly ? {} : { separatorBefore: true }),
      selection,
    });
    previousWasModelOnly = modelOnly;

    for (const option of efforts) {
      rows.push({
        id: pickId(group.id, model.id, option.id),
        label: option.name || option.id,
        icon: { key: effort === option.id ? ICON.check : ICON.dot },
        selection: { ...selection, reasoningEffort: option.id },
      });
    }
  }
  return rows;
}

export function mountWorkspaceContextMenu(ctx, store, React) {
  ctx.inject(['contextMenus'], (scope) => {
    scope.inject(['slots'], (slotScope) => {
      registerMenuIcons(slotScope, React);
    });

    scope.effect(() =>
      scope.contextMenus.register({
        id: 'default-models.workspace',
        target: 'workspace',
        order: 180,
        observe: () => [store],
        resolve: ({ workspaceId, displayTitle }) => {
          const snap = store.getSnapshot();
          if (snap.status === 'idle') {
            store.load(true).catch(() => {});
          }

          const groups = snap.catalog?.groups || [];
          const currentEntry = snap.config.workspaces?.[workspaceId];
          const currentSel = currentEntry?.selection ?? null;
          const wsMeta = snap.workspaces.find((w) => w.id === workspaceId);
          const wsPath = wsMeta?.path ?? currentEntry?.path;
          const wsTitle = displayTitle || wsMeta?.title || currentEntry?.title || workspaceId;

          const save = (selection) =>
            store.setWorkspaceDefault(workspaceId, selection, { path: wsPath, title: wsTitle });
          // Returning the save promise lets the menu report a failed pick instead of closing silently.
          const pick = (row) => ({
            id: row.id,
            label: row.label,
            icon: row.icon,
            ...(row.separatorBefore ? { separatorBefore: true } : {}),
            failureLabel: FAILURE_LABEL,
            run: () => save(row.selection),
          });

          const children = [
            pick({
              id: 'inherit',
              label: '跟随全局默认',
              icon: { key: currentSel === null ? ICON.check : ICON.blank },
              selection: null,
            }),
            ...buildModelRows(groups, currentSel).map(pick),
            {
              id: 'configure',
              label: '更多设置…',
              icon: { key: ICON.blank },
              separatorBefore: true,
              run: () => {
                store.openModal({
                  kind: 'workspace',
                  workspaceId,
                  title: wsTitle,
                  path: wsPath,
                });
              },
            },
          ];

          return [
            {
              id: 'default-model',
              label: `默认模型 · ${currentSel ? formatSelectionShort(currentSel, groups) : '跟随全局'}`,
              icon: { key: ICON.root },
              children,
            },
          ];
        },
      }),
    );
  });
}
