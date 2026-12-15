/**
 * Official `settings.models.footer` slot UI inside "设置 → 模型".
 *
 * Hosts:
 *   1. Pinned Global Default Model (with lock toggle) — ONLY lives here as requested.
 *   2. Schedule Global Default Model.
 *   3. Consolidated overview & fallback manager for all Workspaces and Scheduled Tasks.
 */

import { formatSelection } from './api.js';

export function createSettingsPanelComponent(React, store, ModelPicker) {
  const h = React.createElement;

  return function DefaultModelsSettingsPanel() {
    const snap = React.useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
    const [showWorkspaces, setShowWorkspaces] = React.useState(true);
    const [showSchedules, setShowSchedules] = React.useState(true);

    React.useEffect(() => {
      store.load(false).catch(() => {});
    }, []);

    const groups = snap.catalog?.groups || [];
    const globalCfg = snap.config.globalDefault || { enabled: false, selection: null };
    const scheduleDefCfg = snap.config.scheduleDefault || { selection: null };

    const effectiveGlobalSel = globalCfg.selection || snap.hostDefault || null;
    const workspaceOverrideCount = Object.keys(snap.config.workspaces || {}).length;
    const scheduleOverrideCount = Object.keys(snap.config.schedules || {}).length;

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
      // Selecting a model in the pinned global picker automatically enables the lock.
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
      'section',
      { className: 'dsh-dm-card', 'aria-label': '精细化默认模型策略' },

      // Card Header
      h(
        'div',
        { className: 'dsh-dm-header' },
        h(
          'div',
          null,
          h('h3', { className: 'dsh-dm-title' }, '默认模型策略'),
          h(
            'p',
            { className: 'dsh-dm-subtitle' },
            '分别固定全局默认、每个工作区的默认模型与定时任务默认模型，互不覆盖。',
          ),
        ),
        h(
          'button',
          {
            type: 'button',
            className: 'dsh-dm-btn',
            disabled: snap.status === 'loading' || snap.saving,
            onClick: () => store.load(false).catch(() => {}),
          },
          h(
            'svg',
            {
              width: 12,
              height: 12,
              viewBox: '0 0 16 16',
              fill: 'none',
              stroke: 'currentColor',
              strokeWidth: 1.5,
              strokeLinecap: 'round',
              strokeLinejoin: 'round',
              className: snap.status === 'loading' ? 'dsh-dm-spin' : undefined,
              'aria-hidden': 'true',
            },
            h('path', { d: 'M13.5 8a5.5 5.5 0 1 1-1.4-3.65' }),
            h('path', { d: 'M13.5 2.5v2.8h-2.8' }),
          ),
          h('span', null, '刷新'),
        ),
      ),

      snap.error ? h('div', { className: 'dsh-dm-error' }, `请求失败：${snap.error}`) : null,

      // Section 1: Fixed Global Default
      h(
        'div',
        { className: 'dsh-dm-section' },
        h(
          'div',
          { className: 'dsh-dm-row' },
          h(
            'div',
            { className: 'dsh-dm-label-col' },
            h('div', { className: 'dsh-dm-label' }, '固定全局默认模型'),
            h(
              'div',
              { className: 'dsh-dm-hint' },
              globalCfg.enabled
                ? '已锁定：在会话输入框临时切换模型不会改写全局默认。'
                : '未锁定：沿用 DSH 原生行为（最后一次切换的模型成为全局默认）。',
            ),
          ),
          h(
            'div',
            { className: 'dsh-dm-controls' },
            h(
              'label',
              { className: 'dsh-dm-toggle' },
              h('input', {
                type: 'checkbox',
                checked: Boolean(globalCfg.enabled),
                disabled: snap.saving || (!effectiveGlobalSel && !firstCatalogSelection(groups)),
                onChange: handleToggleGlobalLock,
              }),
              h('span', null, '锁定全局默认'),
            ),
            h(ModelPicker, {
              value: globalCfg.selection,
              groups,
              inheritLabel: snap.hostDefault
                ? `不锁定（当前：${formatSelection(snap.hostDefault, groups)}）`
                : '不锁定',
              disabled: snap.saving,
              onChange: handleGlobalModelChange,
            }),
          ),
        ),
      ),

      // Section 2: Schedule Global Default
      h(
        'div',
        { className: 'dsh-dm-section' },
        h(
          'div',
          { className: 'dsh-dm-row' },
          h(
            'div',
            { className: 'dsh-dm-label-col' },
            h('div', { className: 'dsh-dm-label' }, '定时任务默认模型'),
            h(
              'div',
              { className: 'dsh-dm-hint' },
              '所有未单独指定模型的定时任务均默认使用此模型（也可在「自动化任务」页面顶部直接设置）。',
            ),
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

      // Section 3: Per-Workspace Defaults
      h(
        'div',
        { className: 'dsh-dm-section' },
        h(
          'div',
          { className: 'dsh-dm-row' },
          h(
            'button',
            {
              type: 'button',
              className: 'dsh-dm-fold-btn',
              onClick: () => setShowWorkspaces((v) => !v),
            },
            h('span', null, showWorkspaces ? '▾' : '▸'),
            h('span', null, `工作区默认模型 (${workspaceOverrideCount}/${snap.workspaces.length})`),
          ),
          h('span', { className: 'dsh-dm-hint' }, '也可在左侧栏工作区「…」右键菜单中快速设置'),
        ),
        showWorkspaces
          ? snap.workspaces.length === 0
            ? h('div', { className: 'dsh-dm-hint', style: { marginTop: '8px' } }, '暂无已注册的工作区。')
            : h(
                'div',
                { className: 'dsh-dm-list' },
                snap.workspaces.map((ws) => {
                  const sel = snap.config.workspaces?.[ws.id]?.selection ?? null;
                  return h(
                    'div',
                    { key: ws.id, className: 'dsh-dm-list-item' },
                    h(
                      'div',
                      { className: 'dsh-dm-item-meta' },
                      h(
                        'div',
                        { className: 'dsh-dm-item-title' },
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
                        compact: true,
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
              )
          : null,
      ),

      // Section 4: Per-Schedule Overrides (also fallback if native Schedule DOM changes)
      h(
        'div',
        { className: 'dsh-dm-section' },
        h(
          'div',
          { className: 'dsh-dm-row' },
          h(
            'button',
            {
              type: 'button',
              className: 'dsh-dm-fold-btn',
              onClick: () => setShowSchedules((v) => !v),
            },
            h('span', null, showSchedules ? '▾' : '▸'),
            h('span', null, `定时任务专属模型 (${scheduleOverrideCount}/${snap.schedules.length})`),
          ),
          h('span', { className: 'dsh-dm-hint' }, '也可在「自动化任务」详情编辑区中直接设置'),
        ),
        showSchedules
          ? snap.schedules.length === 0
            ? h('div', { className: 'dsh-dm-hint', style: { marginTop: '8px' } }, '暂无定时任务。')
            : h(
                'div',
                { className: 'dsh-dm-list' },
                snap.schedules.map((task) => {
                  const sel = snap.config.schedules?.[task.id]?.selection ?? null;
                  return h(
                    'div',
                    { key: task.id, className: 'dsh-dm-list-item' },
                    h(
                      'div',
                      { className: 'dsh-dm-item-meta' },
                      h(
                        'div',
                        { className: 'dsh-dm-item-title' },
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
                        compact: true,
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
              )
          : null,
      ),

      // Priority explanation footer
      h(
        'div',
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
