/**
 * Workspace dropdown / context menu integration using DSH's official
 * `ctx.contextMenus.register({ target: 'workspace', ... })` API.
 */

import { formatSelectionShort } from './api.js';

export function mountWorkspaceContextMenu(ctx, store, React) {
  ctx.inject(['contextMenus'], (scope) => {
    // Register a simple inline SVG icon for the context menu item if slots exist.
    scope.inject(['slots'], (slotScope) => {
      if (!React) return;
      slotScope.effect(() =>
        slotScope.slots.register(
          { name: 'contextMenu.icon', key: 'default-models.icon' },
          function DefaultModelsMenuIcon() {
            return React.createElement(
              'svg',
              {
                width: 14,
                height: 14,
                viewBox: '0 0 16 16',
                fill: 'none',
                stroke: 'currentColor',
                strokeWidth: 1.5,
                strokeLinecap: 'round',
                strokeLinejoin: 'round',
                'aria-hidden': 'true',
              },
              React.createElement('circle', { cx: 8, cy: 8, r: 5.5 }),
              React.createElement('circle', { cx: 8, cy: 8, r: 2 }),
            );
          },
        ),
      );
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

          const currentSummary = currentSel ? formatSelectionShort(currentSel, groups) : '跟随全局';

          const children = [
            {
              id: 'inherit',
              label: `${currentSel === null ? '✓ ' : ''}跟随全局默认`,
              run: () => {
                store.setWorkspaceDefault(workspaceId, null, { path: wsPath, title: wsTitle }).catch(() => {});
              },
            },
          ];

          const totalModels = groups.reduce((acc, g) => acc + (g.models?.length || 0), 0);

          if (groups.length > 0) {
            if (totalModels <= 12) {
              // Flat quick-pick list when model count is small (1 hover instead of 2).
              let first = true;
              for (const group of groups) {
                for (const model of group.models || []) {
                  const active =
                    currentSel?.provider === group.id && currentSel?.model === model.id;
                  const defaultEffort = model.reasoning?.defaultEffort;
                  children.push({
                    id: `pick:${group.id}:${model.id}`,
                    label: `${active ? '✓ ' : ''}${model.name || model.id} (${group.name || group.id})`,
                    ...(first ? { separatorBefore: true } : {}),
                    run: () => {
                      store
                        .setWorkspaceDefault(
                          workspaceId,
                          {
                            provider: group.id,
                            model: model.id,
                            ...(defaultEffort ? { reasoningEffort: defaultEffort } : {}),
                          },
                          { path: wsPath, title: wsTitle },
                        )
                        .catch(() => {});
                    },
                  });
                  first = false;
                }
              }
            } else {
              // Group by provider when many models are configured.
              let first = true;
              for (const group of groups) {
                const subItems = (group.models || []).map((model) => {
                  const active =
                    currentSel?.provider === group.id && currentSel?.model === model.id;
                  const defaultEffort = model.reasoning?.defaultEffort;
                  return {
                    id: `pick:${group.id}:${model.id}`,
                    label: `${active ? '✓ ' : ''}${model.name || model.id}`,
                    run: () => {
                      store
                        .setWorkspaceDefault(
                          workspaceId,
                          {
                            provider: group.id,
                            model: model.id,
                            ...(defaultEffort ? { reasoningEffort: defaultEffort } : {}),
                          },
                          { path: wsPath, title: wsTitle },
                        )
                        .catch(() => {});
                    },
                  };
                });
                if (subItems.length > 0) {
                  children.push({
                    id: `provider:${group.id}`,
                    label: `${currentSel?.provider === group.id ? '• ' : ''}${group.name || group.id}`,
                    ...(first ? { separatorBefore: true } : {}),
                    children: subItems,
                  });
                  first = false;
                }
              }
            }
          }

          children.push({
            id: 'configure',
            label: '更多设置（含思考强度）…',
            separatorBefore: true,
            run: () => {
              store.openModal({
                kind: 'workspace',
                workspaceId,
                title: wsTitle,
                path: wsPath,
              });
            },
          });

          return [
            {
              id: 'default-model',
              label: `默认模型 · ${currentSummary}`,
              icon: { key: 'default-models.icon' },
              children,
            },
          ];
        },
      }),
    );
  });
}
