/**
 * Browser client entrypoint for `dsh-default-models`.
 *
 * Mounts three UI integrations:
 *   1. Official `settings.models.footer` slot ("设置 → 模型") for Global Lock, Schedule Default,
 *      and consolidated Workspace/Schedule overview.
 *   2. Official `contextMenus` (`target: 'workspace'`) for per-workspace default model selection.
 *   3. Lightweight Portal overlay inside `[data-testid="task-manager-page"]` ("自动化任务")
 *      plus the Workspace detail modal host mounted in `shell.overlay`.
 */

import { createClientStore } from './api.js';
import { ensureStyles } from './styles.js';
import { createModelPickerComponent, createWorkspaceModalComponent } from './model-picker.js';
import { mountWorkspaceContextMenu } from './workspace-menu.js';
import { createSchedulePortalComponent } from './schedule-portal.js';
import { createSettingsPanelComponent } from './settings-panel.js';

export function createClientPlugin(React, ReactDOM) {
  return {
    name: 'dsh-default-models',
    apply(ctx) {
      const disposeStyles = ensureStyles();
      ctx.effect?.(() => disposeStyles);

      const store = createClientStore(ctx);
      const ModelPicker = createModelPickerComponent(React);
      const SettingsPanel = createSettingsPanelComponent(React, store, ModelPicker);
      const WorkspaceModal = createWorkspaceModalComponent(React, ReactDOM, store, ModelPicker);
      const SchedulePortalHost = createSchedulePortalComponent(React, ReactDOM, store, ModelPicker);

      // Kick off an initial non-blocking load so context menus have fresh data ready.
      store.load(true).catch(() => {});

      // 1. Mount into Settings -> Models footer (official slot).
      ctx.inject(['slots'], (scope) => {
        scope.slots.inject('settings.models.footer', () =>
          scope.slots.register(
            {
              name: 'settings.models.footer',
              id: 'dsh-default-models.settings',
            },
            SettingsPanel,
          ),
        );

        // Mount global overlay host (Workspace modal + Schedule page Portal observer).
        scope.slots.inject('shell.overlay', () =>
          scope.slots.register(
            {
              name: 'shell.overlay',
              id: 'dsh-default-models.overlay',
            },
            function DefaultModelsOverlay() {
              return React.createElement(
                React.Fragment,
                null,
                React.createElement(WorkspaceModal, null),
                React.createElement(SchedulePortalHost, null),
              );
            },
          ),
        );
      });

      // 2. Mount into Workspace `...` / right-click menu (official contextMenus service).
      mountWorkspaceContextMenu(ctx, store, React);
    },
  };
}
