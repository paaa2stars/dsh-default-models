/**
 * Native DSH-style standalone Settings page (`settings.section`, id: 'default-models', label: '默认模型').
 * Follows DSH's native SettingsGeneral layout: page title outside cards, group titles above
 * rounded cards, generous 16px row padding with 0.5px hairline dividers, and soft pill controls.
 */

import { formatSelection, makeClientModelKey, UNSET_REASONING_EFFORT } from './api.js';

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

  function ChevronIcon(open) {
    return h(
      'span',
      {
        className: `dsh-dm-chevron${open ? ' dsh-dm-chevron-open' : ''}`,
        'aria-hidden': 'true',
      },
      h(
        'svg',
        {
          width: 12,
          height: 12,
          viewBox: '0 0 16 16',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.6,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
        },
        h('path', { d: 'M4 6l4 4 4-4' }),
      ),
    );
  }

  function renderCollapsibleSummary({ key, title, hint, expanded, onToggle }) {
    return h(
      'div',
      {
        key,
        className: 'dsh-dm-row dsh-dm-summary-row',
        onClick: onToggle,
      },
      h(
        'div',
        { className: 'dsh-dm-label-col' },
        h('div', { className: 'dsh-dm-label' }, title),
        h('div', { className: 'dsh-dm-hint' }, hint),
      ),
      h(
        'button',
        {
          type: 'button',
          className: 'dsh-dm-btn dsh-dm-btn-soft',
          'aria-expanded': expanded,
          onClick: (e) => {
            e.stopPropagation();
            onToggle();
          },
        },
        expanded ? '收起列表' : '展开配置',
        ChevronIcon(expanded),
      ),
    );
  }

  return function DefaultModelsSettingsPage() {
    const snap = React.useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
    const [showWorkspaces, setShowWorkspaces] = React.useState(false);
    const [showSchedules, setShowSchedules] = React.useState(false);
    const [showReasoningModels, setShowReasoningModels] = React.useState(false);

    React.useEffect(() => {
      store.load(false).catch(() => {});
    }, []);

    const groups = snap.catalog?.groups || [];
    const globalCfg = snap.config.globalDefault || { enabled: false, selection: null };
    const scheduleDefCfg = snap.config.scheduleDefault || { selection: null };
    const reasoningDefaults = snap.config.modelReasoningDefaults || {};
    const adapterDefaults = snap.adapterDefaultEfforts || {};
    const effectiveGlobalSel = globalCfg.selection || snap.hostDefault || null;

    // Workspaces customized vs all
    const customizedWorkspaces = snap.workspaces.filter(
      (ws) => Boolean(snap.config.workspaces?.[ws.id]?.selection),
    );
    const visibleWorkspaces = showWorkspaces ? snap.workspaces : customizedWorkspaces;

    // Schedules customized vs all
    const customizedSchedules = snap.schedules.filter(
      (task) => Boolean(snap.config.schedules?.[task.id]?.selection),
    );
    const visibleSchedules = showSchedules ? snap.schedules : customizedSchedules;

    // Collect all reasoning-capable models grouped by provider.
    const reasoningGroups = [];
    let totalReasoningModels = 0;
    const customizedReasoningEntries = [];
    for (const group of groups) {
      const models = (group.models || []).filter(
        (m) => Array.isArray(m?.reasoning?.efforts) && m.reasoning.efforts.length > 0,
      );
      if (models.length === 0) continue;
      totalReasoningModels += models.length;
      reasoningGroups.push({ id: group.id, name: group.name || group.id, models });
      for (const m of models) {
        const key = makeClientModelKey(group.id, m.id);
        if (reasoningDefaults[key]) {
          customizedReasoningEntries.push({
            providerId: group.id,
            providerName: group.name || group.id,
            model: m,
          });
        }
      }
    }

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

    const hostOutdatedNotice = snap.hostOutdated
      ? h(
          'div',
          { className: 'dsh-dm-warn', role: 'status' },
          `检测到前端界面已更新至 v${snap.clientVersion}，但 DeepSeek Harness 后台进程仍在运行旧版${snap.hostVersion ? `（v${snap.hostVersion}）` : ''}。请完全退出（⌘Q）并重新启动 DeepSeek Harness，使最新后台能力（如单模型默认思考强度）生效。`,
        )
      : null;

    return h(
      'div',
      { className: 'dsh-dm-page', 'aria-label': '默认模型设置' },

      // Top page title outside cards (matching native "通用设置")
      h('h2', { className: 'dsh-dm-page-title' }, '默认模型'),

      hostOutdatedNotice,
      snap.error ? h('div', { className: 'dsh-dm-error', role: 'alert' }, `请求失败：${snap.error}`) : null,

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
              disabled:
                snap.savingKey === 'global' || (!effectiveGlobalSel && !firstCatalogSelection(groups)),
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
              disabled: snap.savingKey === 'global',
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
              disabled: snap.savingKey === 'schedule-default',
              onChange: (nextSel) => {
                store.setScheduleDefault(nextSel).catch(() => {});
              },
            }),
          ),
        ),
      ),

      // Group 2: Per-Workspace Defaults (collapsible)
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
            : [
                renderCollapsibleSummary({
                  key: 'ws-summary',
                  title: '按工作区指定默认模型',
                  hint: `共 ${snap.workspaces.length} 个工作区，已自定义 ${customizedWorkspaces.length} 个`,
                  expanded: showWorkspaces,
                  onToggle: () => setShowWorkspaces((v) => !v),
                }),
                ...visibleWorkspaces.map((ws) => {
                  const sel = snap.config.workspaces?.[ws.id]?.selection ?? null;
                  const rowBusy = snap.savingKey === `workspace:${ws.id}`;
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
                        disabled: rowBusy,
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
                              disabled: rowBusy,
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
              ],
        ),
      ),

      // Group 3: Per-Schedule Overrides (collapsible)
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
            : [
                renderCollapsibleSummary({
                  key: 'sched-summary',
                  title: '按定时任务指定专属模型',
                  hint: `共 ${snap.schedules.length} 个定时任务，已自定义 ${customizedSchedules.length} 个`,
                  expanded: showSchedules,
                  onToggle: () => setShowSchedules((v) => !v),
                }),
                ...visibleSchedules.map((task) => {
                  const sel = snap.config.schedules?.[task.id]?.selection ?? null;
                  const rowBusy = snap.savingKey === `schedule:${task.id}`;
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
                        disabled: rowBusy,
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
                              disabled: rowBusy,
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
              ],
        ),
      ),

      // Group 4: Per-Model Default Reasoning Effort (collapsible)
      h(
        'section',
        { className: 'dsh-dm-group' },
        h(
          'div',
          { className: 'dsh-dm-group-head' },
          h('h3', { className: 'dsh-dm-group-title' }, '模型默认思考强度'),
          h('span', { className: 'dsh-dm-group-sub' }, '切换模型或未单独指定强度时自动生效'),
        ),
        h(
          'div',
          { className: 'dsh-dm-card' },
          totalReasoningModels === 0
            ? h('div', { className: 'dsh-dm-empty-row' }, '当前暂无支持思考强度调节的模型')
            : [
                renderCollapsibleSummary({
                  key: 'reasoning-summary',
                  title: '按模型自定义默认思考强度',
                  hint: `共 ${totalReasoningModels} 个支持思考强度的模型，已自定义 ${customizedReasoningEntries.length} 个`,
                  expanded: showReasoningModels,
                  onToggle: () => setShowReasoningModels((v) => !v),
                }),
                ...(showReasoningModels
                  ? reasoningGroups.map((group) =>
                      h(
                        React.Fragment,
                        { key: `rg:${group.id}` },
                        h('div', { className: 'dsh-dm-provider-subhead' }, group.name),
                        ...group.models.map((m) =>
                          renderReasoningModelRow({
                            h,
                            providerId: group.id,
                            providerName: null,
                            model: m,
                            reasoningDefaults,
                            adapterDefaults,
                            savingKey: snap.savingKey,
                            store,
                          }),
                        ),
                      ),
                    )
                  : customizedReasoningEntries.map(({ providerId, providerName, model }) =>
                      renderReasoningModelRow({
                        h,
                        providerId,
                        providerName,
                        model,
                        reasoningDefaults,
                        adapterDefaults,
                        savingKey: snap.savingKey,
                        store,
                      }),
                    )),
              ],
        ),
      ),

      h(
        'p',
        { className: 'dsh-dm-priority' },
        '生效优先级：单条定时任务专属模型 ＞ 定时任务默认模型 ＞ 工作区默认模型 ＞ 固定全局默认模型；思考强度：显式指定档位 ＞ 单模型默认思考强度 ＞ 服务商默认',
      ),
    );
  };
}

function renderReasoningModelRow({
  h,
  providerId,
  providerName,
  model,
  reasoningDefaults,
  adapterDefaults,
  savingKey,
  store,
}) {
  const key = makeClientModelKey(providerId, model.id);
  const override = reasoningDefaults[key] || '';
  const efforts = model.reasoning?.efforts || [];
  const rowBusy = savingKey === `reasoning:${key}`;

  // Determine the adapter's original defaultEffort (fallback to model.reasoning.defaultEffort when not overridden).
  const rawAdapterDefault =
    key in adapterDefaults ? adapterDefaults[key] : override ? null : (model.reasoning?.defaultEffort ?? null);
  const adapterEffortObj = rawAdapterDefault
    ? efforts.find((e) => e.id === rawAdapterDefault)
    : null;
  const adapterDefaultLabel = rawAdapterDefault
    ? adapterEffortObj?.name || rawAdapterDefault
    : '不指定';

  return h(
    'div',
    { key: `mr:${key}`, className: 'dsh-dm-row' },
    h(
      'div',
      { className: 'dsh-dm-label-col', style: { overflow: 'hidden' } },
      h(
        'div',
        { className: 'dsh-dm-label' },
        h('span', null, model.name || model.id),
        providerName ? h('span', { className: 'dsh-dm-badge' }, providerName) : null,
        override ? h('span', { className: 'dsh-dm-badge dsh-dm-badge-active' }, '已定制') : null,
      ),
      h('div', { className: 'dsh-dm-item-path', title: model.id }, model.id),
    ),
    h(
      'div',
      { className: 'dsh-dm-controls' },
      h(
        'select',
        {
          className: 'dsh-dm-select',
          style: { minWidth: '150px', maxWidth: '220px' },
          value: override,
          disabled: rowBusy,
          'aria-label': `${model.name || model.id} 默认思考强度`,
          onChange: (e) => {
            store.setModelReasoningDefault(providerId, model.id, e.target.value || null).catch(() => {});
          },
        },
        h('option', { value: '' }, `跟随服务商默认（${adapterDefaultLabel}）`),
        efforts.map((eff) => h('option', { key: eff.id, value: eff.id }, eff.name || eff.id)),
        rawAdapterDefault
          ? h('option', { value: UNSET_REASONING_EFFORT }, '不指定（由上游决定）')
          : null,
      ),
      override
        ? h(
            'button',
            {
              type: 'button',
              className: 'dsh-dm-btn dsh-dm-btn-ghost',
              disabled: rowBusy,
              onClick: () => store.setModelReasoningDefault(providerId, model.id, null).catch(() => {}),
            },
            '重置',
          )
        : null,
    ),
  );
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
