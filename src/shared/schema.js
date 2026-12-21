/**
 * Shared schema & normalization utilities for dsh-default-models.
 * Zero external dependencies — usable in both Node host and browser client.
 */

export const CONFIG_VERSION = 1;
const LEGACY_UNSET_REASONING_EFFORT = '__unset__';

/**
 * Build a stable composite key for a provider/model pair.
 * @param {unknown} provider
 * @param {unknown} model
 * @returns {string}
 */
export function makeModelKey(provider, model) {
  const p = typeof provider === 'string' ? provider.trim() : '';
  const m = typeof model === 'string' ? model.trim() : '';
  if (!p || !m) return '';
  return `${p}/${m}`;
}

/**
 * Normalize a ModelSelection-like object.
 * Returns null if invalid or incomplete.
 * @param {unknown} raw
 * @returns {{ provider: string, model: string, reasoningEffort?: string } | null}
 */
export function normalizeSelection(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const provider = typeof raw.provider === 'string' ? raw.provider.trim() : '';
  const model = typeof raw.model === 'string' ? raw.model.trim() : '';
  if (!provider || !model) return null;
  const effort =
    typeof raw.reasoningEffort === 'string' && raw.reasoningEffort.trim() !== ''
      ? raw.reasoningEffort.trim()
      : undefined;
  return effort === undefined ? { provider, model } : { provider, model, reasoningEffort: effort };
}

/**
 * Strict equality check for two selections (including reasoningEffort).
 * @param {{ provider: string, model: string, reasoningEffort?: string } | null | undefined} a
 * @param {{ provider: string, model: string, reasoningEffort?: string } | null | undefined} b
 * @returns {boolean}
 */
export function sameSelection(a, b) {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return (
    a.provider === b.provider &&
    a.model === b.model &&
    (a.reasoningEffort ?? undefined) === (b.reasoningEffort ?? undefined)
  );
}

/**
 * Compact identity of a selection for bookkeeping: `provider/model`, plus `@effort` when set.
 * @param {unknown} raw
 * @returns {string} empty when the value is not a selection
 */
export function selectionKey(raw) {
  const sel = normalizeSelection(raw);
  if (!sel) return '';
  return `${sel.provider}/${sel.model}${sel.reasoningEffort ? `@${sel.reasoningEffort}` : ''}`;
}

/**
 * Normalize filesystem path for stable cross-platform comparison.
 * Strips trailing slashes (except root '/') and normalizes separators.
 * @param {unknown} raw
 * @returns {string}
 */
export function normalizePathKey(raw) {
  if (typeof raw !== 'string') return '';
  let p = raw.trim().replace(/\\/g, '/');
  if (!p) return '';
  while (p.length > 1 && p.endsWith('/')) {
    p = p.slice(0, -1);
  }
  return p;
}

/**
 * Create a fresh default configuration object.
 */
export function createEmptyConfig() {
  return {
    version: CONFIG_VERSION,
    globalDefault: {
      enabled: false,
      selection: null,
    },
    scheduleDefault: {
      selection: null,
    },
    workspaces: {},
    schedules: {},
    modelReasoningDefaults: {},
    // Bookkeeping rather than a rule: which default each session that has not started
    // received, by session id, so a model picked by hand can be told from it.
    appliedDefaults: {},
  };
}

/**
 * Sanitize and upgrade any raw persisted/incoming config object.
 * @param {unknown} raw
 */
export function normalizeConfig(raw) {
  const base = createEmptyConfig();
  if (!raw || typeof raw !== 'object') return base;

  const gd = raw.globalDefault;
  if (gd && typeof gd === 'object') {
    const sel = normalizeSelection(gd.selection);
    base.globalDefault = {
      enabled: Boolean(gd.enabled) && sel !== null,
      selection: sel,
    };
  }

  const sd = raw.scheduleDefault;
  if (sd && typeof sd === 'object') {
    base.scheduleDefault = {
      selection: normalizeSelection(sd.selection),
    };
  }

  if (raw.workspaces && typeof raw.workspaces === 'object') {
    for (const [id, entry] of Object.entries(raw.workspaces)) {
      if (!id || !entry || typeof entry !== 'object') continue;
      const selection = normalizeSelection(entry.selection);
      if (!selection) continue;
      const pathStr = normalizePathKey(entry.path);
      const title = typeof entry.title === 'string' && entry.title.trim() ? entry.title.trim() : undefined;
      base.workspaces[id] = {
        ...(pathStr ? { path: pathStr } : {}),
        ...(title ? { title } : {}),
        selection,
      };
    }
  }

  if (raw.schedules && typeof raw.schedules === 'object') {
    for (const [id, entry] of Object.entries(raw.schedules)) {
      if (!id || !entry || typeof entry !== 'object') continue;
      const selection = normalizeSelection(entry.selection);
      if (!selection) continue;
      const title = typeof entry.title === 'string' && entry.title.trim() ? entry.title.trim() : undefined;
      base.schedules[id] = {
        ...(title ? { title } : {}),
        selection,
      };
    }
  }

  if (raw.modelReasoningDefaults && typeof raw.modelReasoningDefaults === 'object') {
    for (const [key, effort] of Object.entries(raw.modelReasoningDefaults)) {
      if (typeof key !== 'string' || !key.includes('/')) continue;
      const trimmedKey = key.trim();
      const trimmedEffort = typeof effort === 'string' ? effort.trim() : '';
      if (!trimmedKey || !trimmedEffort || trimmedEffort === LEGACY_UNSET_REASONING_EFFORT) continue;
      base.modelReasoningDefaults[trimmedKey] = trimmedEffort;
    }
  }

  if (raw.appliedDefaults && typeof raw.appliedDefaults === 'object') {
    for (const [sessionId, key] of Object.entries(raw.appliedDefaults)) {
      if (sessionId && typeof key === 'string' && key) base.appliedDefaults[sessionId] = key;
    }
  }

  return base;
}

/**
 * Format a selection as a compact human-readable label.
 * @param {{ provider: string, model: string, reasoningEffort?: string } | null | undefined} sel
 * @param {Array<{ id: string, name?: string, models: Array<{ id: string, name?: string }> }>} [groups]
 */
export function formatSelectionLabel(sel, groups) {
  if (!sel) return '';
  let modelName = sel.model;
  let providerName = sel.provider;
  if (Array.isArray(groups)) {
    const group = groups.find((g) => g.id === sel.provider);
    if (group) {
      providerName = group.name || group.id;
      const model = Array.isArray(group.models) ? group.models.find((m) => m.id === sel.model) : undefined;
      if (model && model.name) modelName = model.name;
    }
  }
  const effortPart = sel.reasoningEffort ? ` · ${sel.reasoningEffort}` : '';
  return `${modelName} (${providerName})${effortPart}`;
}
