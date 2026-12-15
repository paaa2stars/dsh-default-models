/**
 * Reusable Provider/Model/ReasoningEffort selector and Workspace Modal dialog.
 */

import { formatSelection, getModelInfo } from './api.js';

const KEY_SEP = '\u0000';

function encodeKey(sel) {
  if (!sel || !sel.provider || !sel.model) return '';
  return `${sel.provider}${KEY_SEP}${sel.model}`;
}

function decodeKey(raw) {
  if (!raw) return null;
  const idx = raw.indexOf(KEY_SEP);
  if (idx <= 0) return null;
  return { provider: raw.slice(0, idx), model: raw.slice(idx + 1) };
}

/**
 * Inline provider/model + optional reasoning effort selector.
 */
export function createModelPickerComponent(React) {
  const h = React.createElement;

  return function ModelPicker({
    value,
    groups,
    inheritLabel,
    disabled,
    compact,
    onChange,
  }) {
    const selectedKey = encodeKey(value);
    const modelInfo = getModelInfo(value, groups);
    const efforts = modelInfo?.reasoning?.efforts ?? [];

    // Check if the currently saved selection is missing from catalog (e.g. removed provider/model).
    const isOrphan = Boolean(value && selectedKey && !modelInfo);

    function handleModelChange(e) {
      const nextRaw = e.target.value;
      if (!nextRaw) {
        onChange(null);
        return;
      }
      const pair = decodeKey(nextRaw);
      if (!pair) return;
      const nextInfo = getModelInfo(pair, groups);
      const defaultEffort = nextInfo?.reasoning?.defaultEffort;
      onChange({
        provider: pair.provider,
        model: pair.model,
        ...(defaultEffort ? { reasoningEffort: defaultEffort } : {}),
      });
    }

    function handleEffortChange(e) {
      if (!value) return;
      const eff = e.target.value;
      onChange({
        provider: value.provider,
        model: value.model,
        ...(eff ? { reasoningEffort: eff } : {}),
      });
    }

    return h(
      'div',
      { className: 'dsh-dm-controls' },
      h(
        'select',
        {
          className: 'dsh-dm-select',
          style: compact ? { minWidth: '150px', maxWidth: '220px', height: '28px' } : undefined,
          value: selectedKey,
          disabled,
          onChange: handleModelChange,
        },
        inheritLabel !== undefined ? h('option', { value: '' }, inheritLabel) : null,
        isOrphan
          ? h('option', { value: selectedKey }, `${value.model} (${value.provider} · 当前不可用)`)
          : null,
        (groups || []).map((group) =>
          h(
            'optgroup',
            { key: group.id, label: group.name || group.id },
            (group.models || []).map((m) =>
              h(
                'option',
                { key: `${group.id}:${m.id}`, value: encodeKey({ provider: group.id, model: m.id }) },
                m.name || m.id,
              ),
            ),
          ),
        ),
      ),
      efforts.length > 0
        ? h(
            'select',
            {
              className: 'dsh-dm-select dsh-dm-select-effort',
              style: compact ? { height: '28px' } : undefined,
              value: value?.reasoningEffort || '',
              disabled,
              title: '推理强度',
              onChange: handleEffortChange,
            },
            h('option', { value: '' }, '默认强度'),
            efforts.map((eff) => h('option', { key: eff.id, value: eff.id }, eff.name || eff.id)),
          )
        : null,
    );
  };
}

/**
 * Modal overlay used by the Workspace context menu's "详细配置（含推理强度）…" action.
 */
export function createWorkspaceModalComponent(React, ReactDOM, store, ModelPicker) {
  const h = React.createElement;

  return function WorkspaceDefaultModelModal() {
    const snap = React.useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
    const req = snap.modalRequest;

    const existing = req?.kind === 'workspace' ? snap.config.workspaces?.[req.workspaceId]?.selection ?? null : null;
    const [draft, setDraft] = React.useState(existing);

    React.useEffect(() => {
      if (req?.kind === 'workspace') {
        store.load(true).catch(() => {});
        setDraft(snap.config.workspaces?.[req.workspaceId]?.selection ?? null);
      }
    }, [req?.workspaceId, req?.kind]);

    React.useEffect(() => {
      if (!req) return undefined;
      const onKey = (e) => {
        if (e.key === 'Escape') store.closeModal();
      };
      window.addEventListener('keydown', onKey);
      return () => window.removeEventListener('keydown', onKey);
    }, [req]);

    if (!req || req.kind !== 'workspace') return null;

    const groups = snap.catalog?.groups || [];
    const fallbackLabel = snap.config.globalDefault?.enabled && snap.config.globalDefault?.selection
      ? `跟随固定全局默认（${formatSelection(snap.config.globalDefault.selection, groups)}）`
      : snap.hostDefault
        ? `跟随全局默认（${formatSelection(snap.hostDefault, groups)}）`
        : '跟随全局默认';

    async function handleSave() {
      await store.setWorkspaceDefault(req.workspaceId, draft, {
        path: req.path,
        title: req.title,
      });
      store.closeModal();
    }

    const content = h(
      'div',
      {
        className: 'dsh-dm-modal-backdrop',
        onClick: (e) => {
          if (e.target === e.currentTarget) store.closeModal();
        },
      },
      h(
        'div',
        { className: 'dsh-dm-modal', role: 'dialog', 'aria-modal': 'true' },
        h('h3', { className: 'dsh-dm-modal-title' }, `工作区默认模型 · ${req.title || req.workspaceId}`),
        req.path ? h('p', { className: 'dsh-dm-modal-desc' }, req.path) : null,
        h(ModelPicker, {
          value: draft,
          groups,
          inheritLabel: fallbackLabel,
          disabled: snap.saving,
          onChange: setDraft,
        }),
        h(
          'p',
          { className: 'dsh-dm-hint', style: { marginTop: '10px' } },
          '作用于该工作区新建会话及尚未开始对话的空白会话，不影响已进行过对话的旧会话。',
        ),
        snap.error ? h('div', { className: 'dsh-dm-error' }, snap.error) : null,
        h(
          'div',
          { className: 'dsh-dm-modal-footer' },
          h(
            'button',
            {
              type: 'button',
              className: 'dsh-dm-btn',
              disabled: snap.saving,
              onClick: () => store.closeModal(),
            },
            '取消',
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'dsh-dm-btn dsh-dm-btn-primary',
              disabled: snap.saving,
              onClick: handleSave,
            },
            snap.saving ? '保存中…' : '保存',
          ),
        ),
      ),
    );

    return ReactDOM.createPortal(content, document.body);
  };
}
