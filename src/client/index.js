/**
 * Browser client entrypoint for `dsh-default-models`.
 *
 * Mounts three UI integrations:
 *   1. Standalone `settings.section` page ("设置 → 默认模型") for the global default, schedule
 *      default, per-workspace / per-schedule overrides and per-model reasoning defaults.
 *   2. A 「默认模型」 row in the Workspace `...` / right-click menu (`contextMenu.content`) that
 *      cascades 默认模型 › 模型 › 思考强度 and saves the pick, and opens this plugin's settings page.
 *   3. Lightweight Portal overlay inside `[data-testid="task-manager-page"]` ("自动化任务")
 *      mounted in `shell.overlay`.
 */

import { attachLocale } from './i18n.js';
import { createClientStore } from './api.js';
import { ensureStyles } from './styles.js';
import { getSectionLabel } from './settings-link.js';
import { createModelPickerComponent } from './model-picker.js';
import { mountWorkspaceMenu } from './workspace-menu.js';
import { createSchedulePortalComponent } from './schedule-portal.js';
import { createSettingsPanelComponent } from './settings-panel.js';

/**
 * @param {any} React
 * @param {any} ReactDOM
 * @param {{ MenuItemButton: any, MenuSurface: any }} Primitives - `@deepseek-ai/dsh-client-ui-primitives/client`.
 */
export function createClientPlugin(React, ReactDOM, Primitives) {
  return {
    name: 'dsh-default-models',
    apply(ctx) {
      const disposeStyles = ensureStyles();
      ctx.effect?.(() => disposeStyles);

      // Attach DSH's client locale service when available so all UI follows the active language.
      const directLocale = ctx.get?.('locale') ?? ctx.locale;
      if (directLocale) {
        attachLocale(directLocale);
        ctx.effect?.(() => () => attachLocale(null));
      } else if (typeof ctx.inject === 'function') {
        ctx.inject(['locale'], (scope) => {
          const svc = scope?.locale ?? scope?.get?.('locale');
          if (!svc) return;
          attachLocale(svc);
          scope.effect?.(() => () => attachLocale(null));
        });
      }

      const store = createClientStore(ctx);
      const ModelPicker = createModelPickerComponent(React);
      const SettingsPanel = createSettingsPanelComponent(React, store, ModelPicker);
      const SchedulePortalHost = createSchedulePortalComponent(React, ReactDOM, store, ModelPicker);

      // Kick off an initial non-blocking load so context menus have fresh data ready.
      store.load(true).catch(() => {});

      // 1. Mount into its own standalone Settings section ("设置 → 默认模型").
      ctx.inject(['slots'], (scope) => {
        scope.slots.inject('settings.section.icon', () =>
          scope.slots.register(
            {
              name: 'settings.section.icon',
              id: 'default-models',
            },
            function DefaultModelsNavIcon({ size = 16 }) {
              return React.createElement(
                'svg',
                {
                  width: size,
                  height: size,
                  viewBox: '0 0 16 16',
                  fill: 'none',
                  stroke: 'currentColor',
                  strokeWidth: 1.4,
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

        scope.slots.inject('settings.section', () =>
          scope.slots.register(
            {
              name: 'settings.section',
              id: 'default-models',
              order: 12,
              label: () => getSectionLabel(),
            },
            SettingsPanel,
          ),
        );

        // Mount global overlay host (Schedule page Portal observer).
        scope.slots.inject('shell.overlay', () =>
          scope.slots.register(
            {
              name: 'shell.overlay',
              id: 'dsh-default-models.overlay',
            },
            SchedulePortalHost,
          ),
        );
      });

      // 2. Mount into Workspace `...` / right-click menu (official contextMenus + slots services).
      mountWorkspaceMenu(ctx, store, React, Primitives);
    },
  };
}
