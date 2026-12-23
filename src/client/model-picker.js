/**
 * Reusable Provider/Model/ReasoningEffort selector.
 */

import { getModelInfo } from './api.js';
import { t, useLocale } from './i18n.js';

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
    const locale = useLocale(React);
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
          'aria-label': t('modelAria', undefined, locale),
          onChange: handleModelChange,
        },
        inheritLabel !== undefined ? h('option', { value: '' }, inheritLabel) : null,
        isOrphan
          ? h('option', { value: selectedKey }, t('orphanModel', { model: value.model, provider: value.provider }, locale))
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
              title: t('reasoningEffortLabel', undefined, locale),
              'aria-label': t('reasoningEffortLabel', undefined, locale),
              onChange: handleEffortChange,
            },
            h('option', { value: '' }, t('defaultReasoningEffort', undefined, locale)),
            isOrphanEffort
              ? h('option', { value: savedEffort }, t('orphanEffort', { effort: savedEffort }, locale))
              : null,
            efforts.map((eff) => h('option', { key: eff.id, value: eff.id }, eff.name || eff.id)),
          )
        : null,
    );
  };
}
