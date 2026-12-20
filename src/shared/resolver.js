/**
 * Pure priority resolution engine for dsh-default-models.
 *
 * Priority chain:
 *   1. Schedule task override (`schedules[taskId]`)        [when kind === 'schedule']
 *   2. Schedule global default (`scheduleDefault`)         [when kind === 'schedule']
 *   3. Default of the one workspace the session directory belongs to (`workspaces[id]`)
 *   4. Pinned global default (`globalDefault` when enabled)
 *   5. Fallback: host's current `agentDefaultModel` (not managed here -> returns null)
 */

import { normalizePathKey } from './schema.js';

/**
 * Find the workspace rule that governs a session directory.
 *
 * A directory belongs to exactly one workspace and only that workspace's own rule applies.
 * When the directory is a registered workspace itself (`target.workspace`), that workspace
 * owns the session even without a rule, so a workspace above it never leaks in: the session
 * follows the global default instead. Otherwise the owner is the most specific (longest)
 * matching path among the registered workspaces and the directories holding a saved rule,
 * which keeps a rule working after its workspace leaves the registry or returns under a new id.
 *
 * @param {Record<string, { path?: string, title?: string, selection: any }>} workspaces
 * @param {{
 *   cwd?: string,
 *   workspace?: { id: string, path?: string } | null,
 *   registeredWorkspaces?: Array<{ id: string, path?: string }>,
 * }} target
 * @returns {{ id: string, entry: { path?: string, title?: string, selection: any } } | null}
 */
export function matchWorkspaceOverride(workspaces, target = {}) {
  if (!workspaces || typeof workspaces !== 'object') return null;

  /** The rule saved for one workspace, matched by id or by its directory. */
  const ruleFor = (id, path) => {
    if (workspaces[id]?.selection) return { id, entry: workspaces[id] };
    // The same directory registered under a new id keeps the rule saved for that path.
    const dir = normalizePathKey(path);
    if (!dir) return null;
    for (const [entryId, entry] of Object.entries(workspaces)) {
      if (entry?.selection && normalizePathKey(entry.path) === dir) return { id: entryId, entry };
    }
    return null;
  };

  // 1) The directory is a registered workspace: only that workspace's own rule applies.
  if (target.workspace?.id) return ruleFor(target.workspace.id, target.workspace.path);

  // 2) Otherwise the owner is the most specific workspace or saved-rule directory above it.
  const cwd = normalizePathKey(target.cwd);
  if (!cwd) return null;

  const owners = [];
  for (const ws of Array.isArray(target.registeredWorkspaces) ? target.registeredWorkspaces : []) {
    const wsPath = normalizePathKey(ws?.path);
    if (ws?.id && wsPath) owners.push({ id: ws.id, path: wsPath });
  }
  for (const [id, entry] of Object.entries(workspaces)) {
    const wsPath = normalizePathKey(entry?.path);
    if (wsPath && entry?.selection) owners.push({ id, path: wsPath });
  }

  let owner = null;
  for (const candidate of owners) {
    const exact = cwd === candidate.path;
    const child = candidate.path === '/' ? cwd.startsWith('/') : cwd.startsWith(`${candidate.path}/`);
    if (!exact && !child) continue;
    if (!owner || candidate.path.length > owner.path.length) owner = candidate;
  }
  if (!owner) return null;

  return ruleFor(owner.id, owner.path);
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
 *   cwd?: string,
 *   workspace?: { id: string, path?: string } | null,
 *   registeredWorkspaces?: Array<{ id: string, path?: string }>,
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
    cwd: context.cwd,
    workspace: context.workspace,
    registeredWorkspaces: context.registeredWorkspaces,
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
