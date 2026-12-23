/**
 * Native DSH-style standalone Settings page (`settings.section`, id: 'default-models', label: '默认模型').
 * Follows DSH's native SettingsGeneral layout: page title outside cards, group titles above
 * rounded cards, generous 16px row padding with 0.5px hairline dividers, and soft pill controls.
 */

import { describeInheritLabels, getPinnedGlobal, makeClientModelKey } from './api.js';
import { t, useLocale } from './i18n.js';

/** How long the row that the Workspace menu pointed out stays highlighted. */
const REVEAL_FLASH_MS = 2400;

export function createSettingsPanelComponent(React, store, ModelPicker) {
  const h = React.createElement;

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

  function renderCollapsibleSummary({ key, title, hint, customizedCount, totalCount, expanded, onToggle, locale }) {
    const canToggle = customizedCount < totalCount;
    const toggleLabel = expanded
      ? customizedCount > 0
        ? t('showCustomizedOnly', undefined, locale)
        : t('collapse', undefined, locale)
      : t('showAll', undefined, locale);
    return h(
      'div',
      {
        key,
        className: `dsh-dm-row${canToggle ? ' dsh-dm-summary-row-expandable' : ''}`,
        onClick: canToggle ? onToggle : undefined,
      },
      h(
        'div',
        { className: 'dsh-dm-label-col' },
        h('div', { className: 'dsh-dm-label' }, title),
        h('div', { className: 'dsh-dm-hint' }, hint),
      ),
      canToggle
        ? h(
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
            toggleLabel,
            ChevronIcon(expanded),
          )
        : null,
    );
  }

  return function DefaultModelsSettingsPage() {
    const snap = React.useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
    const locale = useLocale(React);
    const [showWorkspaces, setShowWorkspaces] = React.useState(false);
    const [showSchedules, setShowSchedules] = React.useState(false);
    const [showReasoningModels, setShowReasoningModels] = React.useState(false);
    const pageRef = React.useRef(null);
    const [flashId, setFlashId] = React.useState(null);
    const revealId = snap.revealRequest;

    React.useEffect(() => {
      store.load(false).catch(() => {});
    }, []);
    React.useEffect(() => {
      if (!flashId) return undefined;
      const timer = setTimeout(() => setFlashId(null), REVEAL_FLASH_MS);
      return () => clearTimeout(timer);
    }, [flashId]);

    const isLoading = snap.status === 'idle' || snap.status === 'loading';
    const groups = snap.catalog?.groups || [];
    const pinnedGlobal = getPinnedGlobal(snap.config);
    const scheduleDefCfg = snap.config.scheduleDefault || { selection: null };
    const inherit = describeInheritLabels(snap, locale);
    const reasoningDefaults = snap.config.modelReasoningDefaults || {};
    const adapterDefaults = snap.adapterDefaultEfforts || {};

    // Asked from the Workspace menu: list every workspace and point out that one's row.
    // The row may still be loading, so the request waits for it.
    React.useEffect(() => {
      if (!revealId) return;
      if (!showWorkspaces) {
        setShowWorkspaces(true);
        return;
      }
      const row = Array.from(pageRef.current?.querySelectorAll('[data-dsh-dm-workspace-row]') ?? []).find(
        (element) => element.getAttribute('data-dsh-dm-workspace-row') === revealId,
      );
      if (!row) return;
      store.clearReveal();
      row.scrollIntoView?.({ block: 'center' });
      setFlashId(revealId);
    }, [revealId, showWorkspaces, isLoading]);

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
        const saved = reasoningDefaults[key];
        if (saved && saved !== '__unset__') {
          customizedReasoningEntries.push({
            providerId: group.id,
            providerName: group.name || group.id,
            model: m,
          });
        }
      }
    }

    // A concrete model pins the global default; the inherit option ("跟随最近使用") unpins it.
    function handleGlobalModelChange(nextSel) {
      store.setGlobalDefault(Boolean(nextSel), nextSel || null).catch(() => {});
    }

    const hostOutdatedNotice = snap.hostOutdated
      ? h(
          'div',
          { className: 'dsh-dm-warn', role: 'status' },
          t(
            'hostOutdatedNotice',
            { clientVersion: snap.clientVersion, hostVersion: snap.hostVersion },
            locale,
          ),
        )
      : null;

    return h(
      'div',
      { ref: pageRef, className: 'dsh-dm-page', 'aria-label': t('settingsPageAria', undefined, locale) },

      // Top page title outside cards (matching native "General")
      h('h2', { className: 'dsh-dm-page-title' }, t('sectionTitle', undefined, locale)),

      hostOutdatedNotice,
      snap.error
        ? h(
            'div',
            { className: 'dsh-dm-error', role: 'alert' },
            t(snap.errorSource === 'load' ? 'loadFailed' : 'saveFailed', { error: snap.error }, locale),
          )
        : null,

      // Group 1: Global & Schedule Defaults
      h(
        'section',
        { className: 'dsh-dm-group' },
        h('h3', { className: 'dsh-dm-group-title' }, t('groupGeneral', undefined, locale)),
        h(
          'div',
          { className: 'dsh-dm-card' },

          // Global default model (pinning is implied by choosing a concrete model)
          h(
            'div',
            { className: 'dsh-dm-row' },
            h(
              'div',
              { className: 'dsh-dm-label-col' },
              h('div', { className: 'dsh-dm-label' }, t('globalDefaultModel', undefined, locale)),
              h(
                'div',
                { className: 'dsh-dm-hint' },
                pinnedGlobal
                  ? t('globalPinnedHint', undefined, locale)
                  : t('globalUnpinnedHint', undefined, locale),
              ),
            ),
            h(ModelPicker, {
              value: pinnedGlobal,
              groups,
              inheritLabel: inherit.globalUnpinned,
              disabled: snap.savingKey === 'global',
              onChange: handleGlobalModelChange,
            }),
          ),

          // Schedule default model
          h(
            'div',
            { className: 'dsh-dm-row' },
            h(
              'div',
              { className: 'dsh-dm-label-col' },
              h('div', { className: 'dsh-dm-label' }, t('scheduleDefaultModel', undefined, locale)),
              h('div', { className: 'dsh-dm-hint' }, t('scheduleDefaultHint', undefined, locale)),
            ),
            h(ModelPicker, {
              value: scheduleDefCfg.selection,
              groups,
              inheritLabel: inherit.scheduleDefault,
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
          h('h3', { className: 'dsh-dm-group-title' }, t('groupWorkspaces', undefined, locale)),
          h('span', { className: 'dsh-dm-group-sub' }, t('groupWorkspacesSub', undefined, locale)),
        ),
        h(
          'div',
          { className: 'dsh-dm-card' },
          isLoading
            ? h('div', { className: 'dsh-dm-empty-row' }, t('loading', undefined, locale))
            : snap.workspaces.length === 0
              ? h('div', { className: 'dsh-dm-empty-row' }, t('emptyWorkspaces', undefined, locale))
              : [
                  renderCollapsibleSummary({
                    key: 'ws-summary',
                    title: t(
                      'workspacesSummaryTitle',
                      { customized: customizedWorkspaces.length, total: snap.workspaces.length },
                      locale,
                    ),
                    hint: t('workspacesSummaryHint', undefined, locale),
                    customizedCount: customizedWorkspaces.length,
                    totalCount: snap.workspaces.length,
                    expanded: showWorkspaces,
                    onToggle: () => setShowWorkspaces((v) => !v),
                    locale,
                  }),
                  ...visibleWorkspaces.map((ws) => {
                    const sel = snap.config.workspaces?.[ws.id]?.selection ?? null;
                    const rowBusy = snap.savingKey === `workspace:${ws.id}`;
                    const wsName = ws.title || ws.id;
                    return h(
                      'div',
                      {
                        key: ws.id,
                        className: `dsh-dm-row${flashId === ws.id ? ' dsh-dm-row-flash' : ''}`,
                        'data-dsh-dm-workspace-row': ws.id,
                      },
                      h(
                        'div',
                        { className: 'dsh-dm-label-col', style: { overflow: 'hidden' } },
                        h(
                          'div',
                          { className: 'dsh-dm-label' },
                          h('span', { className: 'dsh-dm-label-text', title: wsName }, wsName),
                        ),
                        ws.path ? h('div', { className: 'dsh-dm-item-path', title: ws.path }, ws.path) : null,
                      ),
                    h(
                      'div',
                      { className: 'dsh-dm-controls' },
                      h(ModelPicker, {
                        value: sel,
                        groups,
                        inheritLabel: inherit.workspace,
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
                            t('reset', undefined, locale),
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
          h('h3', { className: 'dsh-dm-group-title' }, t('groupSchedules', undefined, locale)),
          h('span', { className: 'dsh-dm-group-sub' }, t('groupSchedulesSub', undefined, locale)),
        ),
        h(
          'div',
          { className: 'dsh-dm-card' },
          isLoading
            ? h('div', { className: 'dsh-dm-empty-row' }, t('loading', undefined, locale))
            : snap.schedules.length === 0
              ? h('div', { className: 'dsh-dm-empty-row' }, t('emptySchedules', undefined, locale))
              : [
                  renderCollapsibleSummary({
                    key: 'sched-summary',
                    title: t(
                      'schedulesSummaryTitle',
                      { customized: customizedSchedules.length, total: snap.schedules.length },
                      locale,
                    ),
                    hint: scheduleDefCfg.selection
                      ? t('schedulesSummaryHintScheduleDefault', undefined, locale)
                      : t('schedulesSummaryHintWorkspaceDefault', undefined, locale),
                    customizedCount: customizedSchedules.length,
                    totalCount: snap.schedules.length,
                    expanded: showSchedules,
                    onToggle: () => setShowSchedules((v) => !v),
                    locale,
                  }),
                  ...visibleSchedules.map((task) => {
                    const sel = snap.config.schedules?.[task.id]?.selection ?? null;
                    const rowBusy = snap.savingKey === `schedule:${task.id}`;
                    const taskName = task.title || task.id;
                    const taskSub = task.cwd || task.id;
                    return h(
                      'div',
                      { key: task.id, className: 'dsh-dm-row' },
                      h(
                        'div',
                        { className: 'dsh-dm-label-col', style: { overflow: 'hidden' } },
                        h(
                          'div',
                          { className: 'dsh-dm-label' },
                          h('span', { className: 'dsh-dm-label-text', title: taskName }, taskName),
                          h(
                            'span',
                            { className: 'dsh-dm-badge' },
                            formatScheduleStatus(task.status, locale),
                          ),
                        ),
                        h('div', { className: 'dsh-dm-item-path', title: taskSub }, taskSub),
                      ),
                    h(
                      'div',
                      { className: 'dsh-dm-controls' },
                      h(ModelPicker, {
                        value: sel,
                        groups,
                        inheritLabel: inherit.scheduleTask,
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
                            t('reset', undefined, locale),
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
          h('h3', { className: 'dsh-dm-group-title' }, t('groupReasoning', undefined, locale)),
          h('span', { className: 'dsh-dm-group-sub' }, t('groupReasoningSub', undefined, locale)),
        ),
        h(
          'div',
          { className: 'dsh-dm-card' },
          isLoading
            ? h('div', { className: 'dsh-dm-empty-row' }, t('loading', undefined, locale))
            : totalReasoningModels === 0
              ? h('div', { className: 'dsh-dm-empty-row' }, t('emptyReasoning', undefined, locale))
              : [
                  renderCollapsibleSummary({
                    key: 'reasoning-summary',
                    title: t(
                      'reasoningSummaryTitle',
                      { customized: customizedReasoningEntries.length, total: totalReasoningModels },
                      locale,
                    ),
                    hint: t('reasoningSummaryHint', undefined, locale),
                    customizedCount: customizedReasoningEntries.length,
                    totalCount: totalReasoningModels,
                    expanded: showReasoningModels,
                    onToggle: () => setShowReasoningModels((v) => !v),
                    locale,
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
                            locale,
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
                        locale,
                      }),
                    )),
              ],
        ),
      ),

      h(
        'div',
        { className: 'dsh-dm-priority' },
        h('p', null, t('priorityModel', undefined, locale)),
        h('p', null, t('priorityEffort', undefined, locale)),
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
  locale,
}) {
  const key = makeClientModelKey(providerId, model.id);
  const rawOverride = reasoningDefaults[key] || '';
  const override = rawOverride === '__unset__' ? '' : rawOverride;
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
    : t('unspecified', undefined, locale);
  const isOrphanOverride = Boolean(
    override && !efforts.some((e) => e.id === override),
  );
  const modelName = model.name || model.id;

  return h(
    'div',
    { key: `mr:${key}`, className: 'dsh-dm-row' },
    h(
      'div',
      { className: 'dsh-dm-label-col', style: { overflow: 'hidden' } },
      h(
        'div',
        { className: 'dsh-dm-label' },
        h('span', { className: 'dsh-dm-label-text', title: modelName }, modelName),
        providerName ? h('span', { className: 'dsh-dm-badge' }, providerName) : null,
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
          'aria-label': t('modelReasoningAria', { modelName }, locale),
          onChange: (e) => {
            store.setModelReasoningDefault(providerId, model.id, e.target.value || null).catch(() => {});
          },
        },
        h('option', { value: '' }, t('followProviderDefault', { label: adapterDefaultLabel }, locale)),
        isOrphanOverride
          ? h('option', { value: override }, t('orphanEffort', { effort: override }, locale))
          : null,
        efforts.map((eff) => h('option', { key: eff.id, value: eff.id }, eff.name || eff.id)),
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
            t('reset', undefined, locale),
          )
        : null,
    ),
  );
}

const SCHEDULE_STATUS_KEYS = {
  active: 'statusActive',
  paused: 'statusPaused',
  disabled: 'statusDisabled',
  completed: 'statusCompleted',
};

function formatScheduleStatus(status, locale) {
  const key = SCHEDULE_STATUS_KEYS[status];
  if (key) return t(key, undefined, locale);
  return status || t('statusUnknown', undefined, locale);
}
