/**
 * Native DSH-style standalone Settings page (`settings.section`, id: 'default-models', label: '默认模型').
 * Follows DSH's native SettingsGeneral layout: page title outside cards, group titles above
 * rounded cards, generous 16px row padding with 0.5px hairline dividers, and soft pill controls.
 */

import { formatSelection } from './api.js';

export function createSettingsPanelComponent(React, store, ModelPicker) {
  const h = React.createElement;

  function PillSwitch({ checked, disabled, onChange }) {
    return h(
      'label',
      { className: 'dsh-dm-switch' },
      h('input', { type: 'checkbox', checked, disabled, onChange }),
      h('span', { className: 'dsh-dm-switch-track' }),
      h('span', { className: 'dsh-dm-switch-thumb' }),
    );
  }

  return function DefaultModelsSettingsPage() {
    const snap = React.useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);

    React.useEffect(() => {
      store.load(false).catch(() => {});
    }, []);

    const groups = snap.catalog?.groups || [];
    const globalCfg = snap.config.globalDefault || { enabled: false, selection: null };
    const scheduleDefCfg = snap.config.scheduleDefault || { selection: null };
    const effectiveGlobalSel = globalCfg.selection || snap.hostDefault || null;

    function handleToggleGlobalLock(e) {
      const checked = e.target.checked;
      const targetSel = globalCfg.selection || snap.hostDefault || firstCatalogSelection(groups);
      if (checked && !targetSel) return;
      store.setGlobalDefault(checked, targetSel).catch(() => {});
    }

    function handleGlobalModelChange(nextSel) {
      if (!nextSel) {
        store.setGlobalDefault(false, null).catch(() => {});
        return;
      }
      store.setGlobalDefault(true, nextSel).catch(() => {});
    }

    const globalFallbackLabel = globalCfg.enabled && globalCfg.selection
      ? `跟随固定全局（${formatSelection(globalCfg.selection, groups)}）`
      : snap.hostDefault
        ? `跟随当前全局（${formatSelection(snap.hostDefault, groups)}）`
        : '跟随全局默认';

    const scheduleFallbackLabel = scheduleDefCfg.selection
      ? `跟随定时默认（${formatSelection(scheduleDefCfg.selection, groups)}）`
      : globalFallbackLabel;

    return h(
      'div',
      { className: 'dsh-dm-page', 'aria-label': '默认模型设置' },

      // Top page title outside cards (matching native "通用设置")
      h('h2', { className: 'dsh-dm-page-title' }, '默认模型'),

      snap.error ? h('div', { className: 'dsh-dm-error' }, `请求失败：${snap.error}`) : null,

      // Group 1: Global & Schedule Defaults
      h(
        'section',
        { className: 'dsh-dm-group' },
        h('h3', { className: 'dsh-dm-group-title' }, '常规'),
        h(
          'div',
          { className: 'dsh-dm-card' },

          // Row 1: Lock toggle
          h(
            'div',
            { className: 'dsh-dm-row' },
            h(
              'div',
              { className: 'dsh-dm-label-col' },
              h('div', { className: 'dsh-dm-label' }, '锁定全局默认模型'),
              h(
                'div',
                { className: 'dsh-dm-hint' },
                globalCfg.enabled
                  ? '已锁定：在会话输入框临时切换模型不会改写全局默认'
                  : '未锁定：沿用 DSH 原生行为（最后一次切换的模型成为全局默认）',
              ),
            ),
            h(PillSwitch, {
              checked: Boolean(globalCfg.enabled),
              disabled: snap.saving || (!effectiveGlobalSel && !firstCatalogSelection(groups)),
              onChange: handleToggleGlobalLock,
            }),
          ),

          // Row 2: Pinned global default model
          h(
            'div',
            { className: 'dsh-dm-row' },
            h(
              'div',
              { className: 'dsh-dm-label-col' },
              h('div', { className: 'dsh-dm-label' }, '全局默认模型'),
              h('div', { className: 'dsh-dm-hint' }, '新会话未命中工作区或定时任务规则时使用的模型'),
            ),
            h(ModelPicker, {
              value: globalCfg.selection,
              groups,
              inheritLabel: snap.hostDefault
                ? `不锁定（${formatSelection(snap.hostDefault, groups)}）`
                : '不锁定',
              disabled: snap.saving,
              onChange: handleGlobalModelChange,
            }),
          ),

          // Row 3: Schedule global default model
          h(
            'div',
            { className: 'dsh-dm-row' },
            h(
              'div',
              { className: 'dsh-dm-label-col' },
              h('div', { className: 'dsh-dm-label' }, '定时任务默认模型'),
              h('div', { className: 'dsh-dm-hint' }, '所有未单独指定模型的定时任务均默认使用此模型'),
            ),
            h(ModelPicker, {
              value: scheduleDefCfg.selection,
              groups,
              inheritLabel: globalFallbackLabel,
              disabled: snap.saving,
              onChange: (nextSel) => {
                store.setScheduleDefault(nextSel).catch(() => {});
              },
            }),
          ),
        ),
      ),

      // Group 2: Per-Workspace Defaults
      h(
        'section',
        { className: 'dsh-dm-group' },
        h(
          'div',
          { className: 'dsh-dm-group-head' },
          h('h3', { className: 'dsh-dm-group-title' }, '工作区默认模型'),
          h('span', { className: 'dsh-dm-group-sub' }, '也可在左侧栏工作区「…」菜单中设置'),
        ),
        h(
          'div',
          { className: 'dsh-dm-card' },
          snap.workspaces.length === 0
            ? h('div', { className: 'dsh-dm-empty-row' }, '暂无已注册的工作区')
            : snap.workspaces.map((ws) => {
                const sel = snap.config.workspaces?.[ws.id]?.selection ?? null;
                return h(
                  'div',
                  { key: ws.id, className: 'dsh-dm-row' },
                  h(
                    'div',
                    { className: 'dsh-dm-label-col', style: { overflow: 'hidden' } },
                    h(
                      'div',
                      { className: 'dsh-dm-label' },
                      h('span', null, ws.title || ws.id),
                      sel ? h('span', { className: 'dsh-dm-badge dsh-dm-badge-active' }, '已定制') : null,
                    ),
                    ws.path ? h('div', { className: 'dsh-dm-item-path', title: ws.path }, ws.path) : null,
                  ),
                  h(
                    'div',
                    { className: 'dsh-dm-controls' },
                    h(ModelPicker, {
                      value: sel,
                      groups,
                      inheritLabel: globalFallbackLabel,
                      disabled: snap.saving,
                      onChange: (nextSel) => {
                        store
                          .setWorkspaceDefault(ws.id, nextSel, { path: ws.path, title: ws.title })
                          .catch(() => {});
                      },
                    }),
                    sel
                      ? h(
                          'button',
                          {
                            type: 'button',
                            className: 'dsh-dm-btn dsh-dm-btn-ghost',
                            disabled: snap.saving,
                            onClick: () =>
                              store
                                .setWorkspaceDefault(ws.id, null, { path: ws.path, title: ws.title })
                                .catch(() => {}),
                          },
                          '重置',
                        )
                      : null,
                  ),
                );
              }),
        ),
      ),

      // Group 3: Per-Schedule Overrides
      h(
        'section',
        { className: 'dsh-dm-group' },
        h(
          'div',
          { className: 'dsh-dm-group-head' },
          h('h3', { className: 'dsh-dm-group-title' }, '定时任务专属模型'),
          h('span', { className: 'dsh-dm-group-sub' }, '也可在「自动化任务」编辑区中直接设置'),
        ),
        h(
          'div',
          { className: 'dsh-dm-card' },
          snap.schedules.length === 0
            ? h('div', { className: 'dsh-dm-empty-row' }, '暂无定时任务')
            : snap.schedules.map((task) => {
                const sel = snap.config.schedules?.[task.id]?.selection ?? null;
                return h(
                  'div',
                  { key: task.id, className: 'dsh-dm-row' },
                  h(
                    'div',
                    { className: 'dsh-dm-label-col', style: { overflow: 'hidden' } },
                    h(
                      'div',
                      { className: 'dsh-dm-label' },
                      h('span', null, task.title || task.id),
                      h(
                        'span',
                        { className: 'dsh-dm-badge' },
                        task.status === 'active' ? '运行中' : task.status,
                      ),
                      sel ? h('span', { className: 'dsh-dm-badge dsh-dm-badge-active' }, '已定制') : null,
                    ),
                    h('div', { className: 'dsh-dm-item-path' }, task.cwd || task.id),
                  ),
                  h(
                    'div',
                    { className: 'dsh-dm-controls' },
                    h(ModelPicker, {
                      value: sel,
                      groups,
                      inheritLabel: scheduleFallbackLabel,
                      disabled: snap.saving,
                      onChange: (nextSel) => {
                        store
                          .setScheduleTaskDefault(task.id, nextSel, { title: task.title })
                          .catch(() => {});
                      },
                    }),
                    sel
                      ? h(
                          'button',
                          {
                            type: 'button',
                            className: 'dsh-dm-btn dsh-dm-btn-ghost',
                            disabled: snap.saving,
                            onClick: () =>
                              store
                                .setScheduleTaskDefault(task.id, null, { title: task.title })
                                .catch(() => {}),
                          },
                          '重置',
                        )
                      : null,
                  ),
                );
              }),
        ),
      ),

      h(
        'p',
        { className: 'dsh-dm-priority' },
        '生效优先级：单条定时任务专属模型 ＞ 定时任务默认模型 ＞ 工作区默认模型 ＞ 固定全局默认模型',
      ),
    );
  };
}

function firstCatalogSelection(groups) {
  if (!Array.isArray(groups)) return null;
  for (const g of groups) {
    const m = g?.models?.[0];
    if (g?.id && m?.id) {
      return {
        provider: g.id,
        model: m.id,
        ...(m.reasoning?.defaultEffort ? { reasoningEffort: m.reasoning.defaultEffort } : {}),
      };
    }
  }
  return null;
}
