/**
 * Reusable Provider/Model/ReasoningEffort selector and Workspace Modal dialog.
 */

import { describeInheritLabels, getModelInfo } from './api.js';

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
    const savedEffort = value?.reasoningEffort || '';
    const isOrphanEffort = Boolean(savedEffort && !efforts.some((e) => e.id === savedEffort));

    function handleModelChange(e) {
      const nextRaw = e.target.value;
      if (!nextRaw) {
        onChange(null);
        return;
      }
      const pair = decodeKey(nextRaw);
      if (!pair) return;
      // Leave reasoningEffort unset: "默认思考强度" is resolved at call time from the model's
      // current default (incl. per-model overrides), never frozen into the saved selection.
      onChange({ provider: pair.provider, model: pair.model });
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
          'aria-label': '模型',
          onChange: handleModelChange,
        },
        inheritLabel !== undefined ? h('option', { value: '' }, inheritLabel) : null,
        isOrphan
          ? h('option', { value: selectedKey }, `${value.model} (${value.provider} · 已不可用)`)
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
              title: '思考强度',
              'aria-label': '思考强度',
              onChange: handleEffortChange,
            },
            h('option', { value: '' }, '默认思考强度'),
            isOrphanEffort
              ? h('option', { value: savedEffort }, `${savedEffort}（已不可用）`)
              : null,
            efforts.map((eff) => h('option', { key: eff.id, value: eff.id }, eff.name || eff.id)),
          )
        : null,
    );
  };
}

/**
 * Modal overlay used by the Workspace context menu's "更多设置（含思考强度）…" action.
 */
export function createWorkspaceModalComponent(React, ReactDOM, store, ModelPicker) {
  const h = React.createElement;

  return function WorkspaceDefaultModelModal() {
    const snap = React.useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
    const req = snap.modalRequest;

    const existing = req?.kind === 'workspace' ? snap.config.workspaces?.[req.workspaceId]?.selection ?? null : null;
    const [draft, setDraft] = React.useState(existing);
    const [saving, setSaving] = React.useState(false);
    const [saveError, setSaveError] = React.useState(null);

    React.useEffect(() => {
      if (req?.kind === 'workspace') {
        store.load(true).catch(() => {});
        setDraft(snap.config.workspaces?.[req.workspaceId]?.selection ?? null);
        setSaving(false);
        setSaveError(null);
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
    const fallbackLabel = describeInheritLabels(snap).workspace;

    async function handleSave() {
      setSaving(true);
      setSaveError(null);
      try {
        await store.setWorkspaceDefault(req.workspaceId, draft, {
          path: req.path,
          title: req.title,
        });
        store.closeModal();
      } catch (err) {
        setSaveError(err instanceof Error ? err.message : String(err));
      } finally {
        setSaving(false);
      }
    }

    const content = h(
      'div',
      {
        className: 'dsh-dm-modal-backdrop',
        onClick: (e) => {
          if (e.target === e.currentTarget && !saving) store.closeModal();
        },
      },
      h(
        'div',
        { className: 'dsh-dm-modal', role: 'dialog', 'aria-modal': 'true' },
        h('h3', { className: 'dsh-dm-modal-title' }, `「${req.title || req.workspaceId}」的默认模型`),
        req.path ? h('p', { className: 'dsh-dm-modal-desc' }, req.path) : null,
        h(ModelPicker, {
          value: draft,
          groups,
          inheritLabel: fallbackLabel,
          disabled: saving,
          onChange: setDraft,
        }),
        h(
          'p',
          { className: 'dsh-dm-hint', style: { marginTop: '10px' } },
          '作用于该工作区的新建和空白会话，已有对话的会话不受影响。',
        ),
        saveError
          ? h('div', { className: 'dsh-dm-error', role: 'alert', style: { marginTop: '10px' } }, `保存失败：${saveError}`)
          : null,
        h(
          'div',
          { className: 'dsh-dm-modal-footer' },
          h(
            'button',
            {
              type: 'button',
              className: 'dsh-dm-btn',
              disabled: saving,
              onClick: () => store.closeModal(),
            },
            '取消',
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'dsh-dm-btn dsh-dm-btn-primary',
              disabled: saving,
              onClick: handleSave,
            },
            saving ? '保存中…' : '保存',
          ),
        ),
      ),
    );

    return ReactDOM.createPortal(content, document.body);
  };
}
