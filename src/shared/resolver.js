/**
 * Pure priority resolution engine for dsh-default-models.
 *
 * Priority chain:
 *   1. Schedule task override (`schedules[taskId]`)        [when kind === 'schedule']
 *   2. Schedule global default (`scheduleDefault`)         [when kind === 'schedule']
 *   3. Workspace default (`workspaces[id]` or path match)
 *   4. Pinned global default (`globalDefault` when enabled)
 *   5. Fallback: host's current `agentDefaultModel` (not managed here -> returns null)
 */

import { normalizePathKey } from './schema.js';

/**
 * Find the matching workspace override entry.
 * 1) Exact match by workspaceId.
 * 2) Exact or longest-prefix path match against stored workspace paths.
 *
 * @param {Record<string, { path?: string, title?: string, selection: any }>} workspaces
 * @param {{ workspaceId?: string, cwd?: string }} target
 * @returns {{ id: string, entry: { path?: string, title?: string, selection: any } } | null}
 */
export function matchWorkspaceOverride(workspaces, target = {}) {
  if (!workspaces || typeof workspaces !== 'object') return null;

  if (target.workspaceId && workspaces[target.workspaceId]?.selection) {
    return { id: target.workspaceId, entry: workspaces[target.workspaceId] };
  }

  const cwd = normalizePathKey(target.cwd);
  if (!cwd) return null;

  let best = null;
  let bestLen = -1;

  for (const [id, entry] of Object.entries(workspaces)) {
    if (!entry?.selection || !entry.path) continue;
    const wsPath = normalizePathKey(entry.path);
    if (!wsPath) continue;
    const exact = cwd === wsPath;
    const child = wsPath === '/' ? cwd.startsWith('/') : cwd.startsWith(`${wsPath}/`);
    if ((exact || child) && wsPath.length > bestLen) {
      bestLen = wsPath.length;
      best = { id, entry };
    }
  }

  return best;
}

/**
 * Resolve the ordered list of candidate selections for a session or scheduled delivery.
 * Returning all matching candidates in priority order allows the host to fall back
 * gracefully if a higher-priority model was removed from the provider catalog.
 *
 * @param {ReturnType<import('./schema.js').normalizeConfig>} config
 * @param {{
 *   isSchedule?: boolean,
 *   taskId?: string,
 *   taskIds?: string[],
 *   workspaceId?: string,
 *   cwd?: string,
 * }} context
 * @returns {Array<{
 *   source: 'schedule-task' | 'schedule-default' | 'workspace' | 'global',
 *   key?: string,
 *   selection: { provider: string, model: string, reasoningEffort?: string }
 * }>}
 */
export function resolveCandidates(config, context = {}) {
  const candidates = [];
  if (!config) return candidates;

  if (context.isSchedule) {
    const ids = [];
    if (context.taskId) ids.push(context.taskId);
    if (Array.isArray(context.taskIds)) {
      for (const id of context.taskIds) {
        if (id && !ids.includes(id)) ids.push(id);
      }
    }
    for (const id of ids) {
      const taskEntry = config.schedules?.[id];
      if (taskEntry?.selection) {
        candidates.push({
          source: 'schedule-task',
          key: id,
          selection: { ...taskEntry.selection },
        });
        break;
      }
    }

    if (config.scheduleDefault?.selection) {
      candidates.push({
        source: 'schedule-default',
        selection: { ...config.scheduleDefault.selection },
      });
    }
  }

  const wsMatch = matchWorkspaceOverride(config.workspaces, {
    workspaceId: context.workspaceId,
    cwd: context.cwd,
  });
  if (wsMatch?.entry?.selection) {
    candidates.push({
      source: 'workspace',
      key: wsMatch.id,
      selection: { ...wsMatch.entry.selection },
    });
  }

  if (config.globalDefault?.enabled && config.globalDefault?.selection) {
    candidates.push({
      source: 'global',
      selection: { ...config.globalDefault.selection },
    });
  }

  return candidates;
}

/**
 * Convenience helper returning the highest-priority resolved selection, or null.
 */
export function resolvePrimary(config, context = {}) {
  const list = resolveCandidates(config, context);
  return list.length > 0 ? list[0] : null;
}
