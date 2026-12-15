/**
 * Shared schema & normalization utilities for dsh-default-models.
 * Zero external dependencies — usable in both Node host and browser client.
 */

export const CONFIG_VERSION = 1;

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
