/**
 * Host runtime controller for dsh-default-models.
 *
 * Responsibilities:
 *   1. Pin/lock global `agentDefaultModel` so ad-hoc session switches do not overwrite it.
 *   2. Apply workspace/global default model on `agent/created` for sessions that have sent no
 *      request: fresh ones, and blank ones reopened later that still carry the default this
 *      plugin gave them. A model picked by hand is never touched.
 *      A session belongs to exactly one workspace (the one owning its directory, else the
 *      closest registered one above it) and never inherits a workspace rule from above.
 *   3. Apply schedule task / schedule default model on `schedule/resolve-agent` and
 *      `agent/inbox/inserted` (when `message.source.kind === 'schedule'`).
 *   4. Keep live blank sessions synced when workspace/global defaults change.
 */

import { readFileSync } from 'node:fs';
import {
  makeModelKey,
  normalizePathKey,
  normalizeSelection,
  sameSelection,
  selectionKey,
} from '../shared/schema.js';
import { resolveCandidates } from '../shared/resolver.js';
import {
  extractScheduleIdsFromMessage,
  findTasksForSession,
  summarizeScheduleEntry,
} from './schedule-match.js';

const CORDIS_ORIGINAL = Symbol.for('cordis.original');

/** Sessions remembered as following a default; abandoned ones leave oldest first. */
const MAX_TRACKED_SESSIONS = 500;

/**
 * How a session directory relates to the registered workspaces.
 * @typedef {{
 *   registeredWorkspaces: Array<{ id: string, path: string }>,
 *   workspace?: { id: string, path: string },
 *   nearest?: { id: string, path: string },
 * }} WorkspaceContext
 */

function unwrapCordisService(svc) {
  return svc && typeof svc === 'object' && svc[CORDIS_ORIGINAL] ? svc[CORDIS_ORIGINAL] : svc;
}

const PLUGIN_VERSION = (() => {
  try {
    const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
    return typeof pkg?.version === 'string' ? pkg.version : '';
  } catch {
    return '';
  }
})();

export class DefaultModelsController {
  /**
   * @param {any} ctx - Cordis host context
   * @param {import('./store.js').DefaultModelsStore} store
   */
  constructor(ctx, store) {
    this.ctx = ctx;
    this.store = store;
    /** @type {((next: any) => Promise<void>) | null} */
    this.originalSaveSelection = null;
    /** @type {((registration: any, model: string, resolved: any) => any) | null} */
    this.originalNormalizeModelInfo = null;
    /** @type {Map<string, string | null>} */
    this.adapterDefaultEfforts = new Map();
    /** @type {Map<string, any>} */
    this.liveAgents = new Map();
    /** @type {number} */
    this.maxTrackedSessions = MAX_TRACKED_SESSIONS;
    /** @type {Map<string, number>} */
    this.recentlyAppliedScheduleAt = new Map();
  }

  /**
   * Wire all Cordis hooks and service injections.
   */
  mount() {
    const { ctx } = this;

    // 1. Lock agentDefaultModel.saveSelection when pinned global default is enabled.
    ctx.inject(['agentDefaultModel'], (scope) => {
      const service = scope.agentDefaultModel;
      const originalMethod = service.saveSelection;
      const boundOriginal = originalMethod.bind(service);
      this.originalSaveSelection = boundOriginal;

      service.saveSelection = async (next) => {
        const cfg = this.store.getSnapshot();
        if (cfg.globalDefault?.enabled && cfg.globalDefault?.selection) {
          this.logDebug(
            `blocked overwrite of pinned global default (${cfg.globalDefault.selection.provider}/${cfg.globalDefault.selection.model}) by session switch to ${next?.provider}/${next?.model}`,
          );
          return;
        }
        return boundOriginal(next);
      };

      scope.effect(() => () => {
        if (service.saveSelection !== originalMethod) {
          service.saveSelection = originalMethod;
        }
        if (this.originalSaveSelection === boundOriginal) {
          this.originalSaveSelection = null;
        }
      });

      // On startup, align host agentDefaultModel with pinned global default if enabled.
      const cfg = this.store.getSnapshot();
      if (cfg.globalDefault?.enabled && cfg.globalDefault?.selection) {
        this.syncPinnedGlobalToHost(cfg.globalDefault.selection).catch((err) => {
          this.logWarn(`failed to sync pinned global default on startup: ${String(err)}`);
        });
      }
    });

    // 1b. Override per-model `reasoning.defaultEffort` cleanly at `llm.normalizeModelInfo`.
    // Every DSH consumer (chat model picker catalog, resolveCallConfig, prepareCall, subagents, ACP)
    // flows through `normalizeModelInfo`, so one hook covers the entire runtime uniformly.
    ctx.inject(['llm'], (scope) => {
      const llm = unwrapCordisService(scope.llm);
      if (!llm || typeof llm.normalizeModelInfo !== 'function') return;
      const hadOwn = Object.prototype.hasOwnProperty.call(llm, 'normalizeModelInfo');
      const originalNormalize = llm.normalizeModelInfo;
      const boundOriginal = originalNormalize.bind(llm);
      this.originalNormalizeModelInfo = boundOriginal;

      const wrappedNormalize = (registration, model, resolved) => {
        const info = boundOriginal(registration, model, resolved);
        if (info?.reasoning && Array.isArray(info.reasoning.efforts)) {
          const key = makeModelKey(info.provider, info.id);
          if (key) {
            this.adapterDefaultEfforts.set(key, info.reasoning.defaultEffort ?? null);
          }
          return this.applyReasoningDefaultOverride(info);
        }
        return info;
      };
      llm.normalizeModelInfo = wrappedNormalize;

      scope.effect(() => () => {
        if (llm.normalizeModelInfo === wrappedNormalize) {
          if (hadOwn) {
            llm.normalizeModelInfo = originalNormalize;
          } else {
            delete llm.normalizeModelInfo;
          }
        }
        if (this.originalNormalizeModelInfo === boundOriginal) {
          this.originalNormalizeModelInfo = null;
        }
      });
    });

    // 2. Track live agents and apply workspace/global/schedule defaults on agent/created.
    ctx.on('agent/created', async ({ agent }) => {
      if (!agent?.id) return;
      this.liveAgents.set(agent.id, agent);

      if (agent.session?.header?.origin === 'subagent') return;

      if (!this.followsDefaults(agent)) return;

      const cwd = this.getAgentCwd(agent);
      const workspaceContext = await this.resolveWorkspaceContext(cwd);
      const scheduleTasks = await this.lookupScheduleTasksForSession(agent.id);
      const taskIds = scheduleTasks
        .map((t) => t?.record?.id ?? t?.id)
        .filter((id) => typeof id === 'string' && id.length > 0);

      const isSchedule = taskIds.length > 0;
      await this.applyResolvedModel(agent, {
        isSchedule,
        taskIds,
        cwd,
        workspaceContext,
        allowFallbackOnNonBlank: false,
      });
    });

    ctx.on('agent/disposed', ({ agent }) => {
      if (agent?.id) {
        this.liveAgents.delete(agent.id);
        this.recentlyAppliedScheduleAt.delete(agent.id);
      }
    });

    // 3. Hook schedule/resolve-agent waterfall (runs right before scheduled message delivery).
    ctx.on('schedule/resolve-agent', async (sessionId, next) => {
      const agent = await next();
      if (!agent) return agent;

      this.liveAgents.set(agent.id, agent);
      const cwd = this.getAgentCwd(agent);
      const workspaceContext = await this.resolveWorkspaceContext(cwd);
      const scheduleTasks = await this.lookupScheduleTasksForSession(sessionId);
      const taskIds = scheduleTasks
        .map((t) => t?.record?.id ?? t?.id)
        .filter((id) => typeof id === 'string' && id.length > 0);

      // A session that stopped following the defaults only switches for a schedule-specific rule.
      const requireScheduleRule = !this.followsDefaults(agent);
      await this.applyResolvedModel(agent, {
        isSchedule: true,
        taskIds,
        cwd,
        workspaceContext,
        requireScheduleRule,
      });
      this.recentlyAppliedScheduleAt.set(agent.id, Date.now());
      return agent;
    });

    // 4. Synchronous refinement on agent/inbox/inserted for exact schedule_id in reminder framing.
    ctx.on('agent/inbox/inserted', ({ agent, message }) => {
      if (!agent || !message || message.source?.kind !== 'schedule') return;
      const taskIds = extractScheduleIdsFromMessage(message);
      const cwd = this.getAgentCwd(agent);
      const follows = this.followsDefaults(agent);
      const cfg = this.store.getSnapshot();
      const workspaceContext = this.resolveWorkspaceContextSync(cwd);
      const candidates = resolveCandidates(cfg, {
        isSchedule: true,
        taskIds,
        cwd,
        ...workspaceContext,
      });

      const chosen = !follows
        ? candidates.find((c) => c.source === 'schedule-task' || c.source === 'schedule-default')
        : candidates[0];

      if (!chosen) return;
      try {
        agent.model?.select?.(chosen.selection);
        void this.rememberAppliedDefault(agent.id, chosen.selection);
      } catch (err) {
        this.logWarn(`failed to select schedule model synchronously on inbox insert: ${String(err)}`);
      }
    });
  }

  /**
   * Whether a session still follows the defaults: it has sent no request, and the model it
   * records is the one this plugin applied to it. A blank session reopened after a default
   * changed, or after the Host restarted, therefore picks the current default up again, while
   * a model picked by hand in a blank session stays. A session with no remembered default
   * predates that bookkeeping and can only hold an old default.
   * A started session never follows, and is no longer remembered.
   * @param {any} agent
   */
  followsDefaults(agent) {
    if (!this.hasNoCompletedOrStartedRequests(agent)) {
      void this.forgetAppliedDefault(agent.id);
      return false;
    }
    const recorded = selectionKey(this.recordedSelection(agent));
    if (!recorded) return true;
    const applied = this.store.getSnapshot().appliedDefaults?.[agent.id];
    return applied === undefined || applied === recorded;
  }

  /** @param {any} agent */
  recordedSelection(agent) {
    try {
      return agent?.model?.recordedSelection?.() ?? null;
    } catch {
      return null;
    }
  }

  /**
   * Check whether an agent's session has not yet executed any LLM request (0 turns).
   * @param {any} agent
   */
  hasNoCompletedOrStartedRequests(agent) {
    try {
      return agent?.session?.requestHeader?.() === undefined;
    } catch {
      return false;
    }
  }

  /** @param {any} agent */
  getAgentCwd(agent) {
    return agent?.session?.header?.cwd ?? agent?.cwd ?? undefined;
  }

  /**
   * Describe how a session directory relates to the registered workspaces.
   * `workspace` is the registered workspace whose directory is the session directory itself;
   * `nearest` is the closest one at or above it. Both are absent when none matches.
   * @param {string | undefined} cwd
   * @returns {Promise<WorkspaceContext>}
   */
  async resolveWorkspaceContext(cwd) {
    const registeredWorkspaces = this.listWorkspaces();
    if (!cwd) return { registeredWorkspaces };

    // The host compares realpath-normalized directories, so symlinks and letter case
    // still bind a session to the workspace that owns its directory.
    const registry = this.ctx.get?.('workspaceRegistry');
    if (registry && typeof registry.resolveByPath === 'function') {
      try {
        const ws = await registry.resolveByPath(cwd);
        if (ws?.id) {
          const own = { id: ws.id, path: ws.path };
          return { registeredWorkspaces, workspace: own, nearest: own };
        }
      } catch {
        // A missing directory rejects here; the registered list below still applies.
      }
    }
    return this.resolveWorkspaceContextSync(cwd, registeredWorkspaces);
  }

  /**
   * Synchronous variant used where the registry cannot be awaited.
   * @param {string | undefined} cwd
   * @param {Array<{ id: string, path: string }>} [registeredWorkspaces]
   * @returns {WorkspaceContext}
   */
  resolveWorkspaceContextSync(cwd, registeredWorkspaces = this.listWorkspaces()) {
    const normalizedCwd = normalizePathKey(cwd);
    if (!normalizedCwd) return { registeredWorkspaces };

    let nearest;
    let nearestLen = -1;
    for (const ws of registeredWorkspaces) {
      const wsPath = normalizePathKey(ws?.path);
      if (!wsPath) continue;
      const exact = normalizedCwd === wsPath;
      const child = wsPath === '/' ? normalizedCwd.startsWith('/') : normalizedCwd.startsWith(`${wsPath}/`);
      if ((exact || child) && wsPath.length > nearestLen) {
        nearestLen = wsPath.length;
        nearest = { id: ws.id, path: ws.path };
      }
    }
    if (!nearest) return { registeredWorkspaces };
    return {
      registeredWorkspaces,
      workspace: nearestLen === normalizedCwd.length ? nearest : undefined,
      nearest,
    };
  }

  /** @param {string} sessionId */
  async lookupScheduleTasksForSession(sessionId) {
    const scheduleSvc = this.ctx.get?.('schedule');
    if (!scheduleSvc || typeof scheduleSvc.catalog !== 'function') return [];
    try {
      const entries = await scheduleSvc.catalog();
      return findTasksForSession(entries, sessionId);
    } catch {
      return [];
    }
  }

  /**
   * Validate a selection against ctx.llm if available.
   * @param {{ provider: string, model: string, reasoningEffort?: string }} selection
   */
  async isSelectionAvailable(selection) {
    const llm = this.ctx.get?.('llm');
    if (!llm || typeof llm.resolveCallConfig !== 'function') return true;
    try {
      await llm.resolveCallConfig(selection);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Resolve and apply the first valid candidate selection to an agent.
   */
  async applyResolvedModel(agent, opts) {
    const cfg = this.store.getSnapshot();
    let candidates = resolveCandidates(cfg, {
      isSchedule: Boolean(opts.isSchedule),
      taskIds: opts.taskIds,
      cwd: opts.cwd,
      ...opts.workspaceContext,
    });

    if (opts.requireScheduleRule) {
      candidates = candidates.filter((c) => c.source === 'schedule-task' || c.source === 'schedule-default');
    }

    for (const candidate of candidates) {
      const available = await this.isSelectionAvailable(candidate.selection);
      if (!available) {
        this.logWarn(
          `configured ${candidate.source} model ${candidate.selection.provider}/${candidate.selection.model} is unavailable; falling back to next tier`,
        );
        continue;
      }
      try {
        agent.model?.select?.(candidate.selection);
        this.logDebug(
          `applied ${candidate.source} default (${candidate.selection.provider}/${candidate.selection.model}) to session ${agent.id}`,
        );
        await this.rememberAppliedDefault(agent.id, candidate.selection);
        return candidate;
      } catch (err) {
        this.logWarn(`failed to apply model ${candidate.selection.provider}/${candidate.selection.model}: ${String(err)}`);
      }
    }
    await this.forgetAppliedDefault(agent.id);
    return null;
  }

  /**
   * Persist our pinned global default into DSH's own `agentDefaultModel` service
   * so native consumers (e.g. cold boot, fork, headless) stay aligned.
   * @param {{ provider: string, model: string, reasoningEffort?: string }} selection
   */
  async syncPinnedGlobalToHost(selection) {
    const normalized = normalizeSelection(selection);
    if (!normalized) return;
    const service = this.ctx.get?.('agentDefaultModel');
    if (!service || !this.originalSaveSelection) return;
    const current = service.currentSelection?.();
    if (sameSelection(current, normalized)) return;
    const available = await this.isSelectionAvailable(normalized);
    if (!available) {
      this.logWarn(`skip syncing unavailable pinned global default ${normalized.provider}/${normalized.model}`);
      return;
    }
    await this.originalSaveSelection(normalized);
  }

  /**
   * Remember the default a blank session received, so a later reopen can tell it from a model
   * picked by hand. Best effort: a lost entry only means that session keeps its recorded model.
   * @param {string} sessionId
   * @param {{ provider: string, model: string, reasoningEffort?: string }} selection
   */
  rememberAppliedDefault(sessionId, selection) {
    return this.updateAppliedDefaults((applied) => {
      delete applied[sessionId];
      applied[sessionId] = selectionKey(selection);
      // Only blank sessions need an entry, so abandoned ones leave oldest first.
      const stale = Object.keys(applied).slice(0, Math.max(0, Object.keys(applied).length - this.maxTrackedSessions));
      for (const id of stale) delete applied[id];
    });
  }

  /** @param {string} sessionId */
  forgetAppliedDefault(sessionId) {
    if (this.store.getSnapshot().appliedDefaults?.[sessionId] === undefined) return Promise.resolve();
    return this.updateAppliedDefaults((applied) => {
      delete applied[sessionId];
    });
  }

  /** @param {(applied: Record<string, string>) => void} change */
  updateAppliedDefaults(change) {
    return this.store
      .update((draft) => {
        if (!draft.appliedDefaults) draft.appliedDefaults = {};
        change(draft.appliedDefaults);
      })
      .catch((err) => {
        this.logWarn(`failed to record the default applied to a session: ${String(err)}`);
      });
  }

  /**
   * Propagate updated workspace/global defaults to live blank (0-turn) sessions.
   * Sessions that have already executed turns, or whose model was picked by hand, are never touched.
   */
  async refreshBlankLiveSessions(targetWorkspaceId) {
    for (const [, agent] of this.liveAgents) {
      if (!agent || agent.session?.header?.origin === 'subagent') continue;
      if (!this.followsDefaults(agent)) continue;
      const cwd = this.getAgentCwd(agent);
      const workspaceContext = await this.resolveWorkspaceContext(cwd);
      // A workspace rule change only concerns the sessions that belong to that workspace.
      if (targetWorkspaceId && workspaceContext.nearest?.id !== targetWorkspaceId) continue;
      const applied = await this.applyResolvedModel(agent, {
        isSchedule: false,
        cwd,
        workspaceContext,
      });
      // If workspace override was cleared and global lock isn't enabled, fall back to host default.
      if (!applied) {
        const hostDef = this.getHostDefaultModel();
        if (hostDef) {
          try {
            agent.model?.select?.(hostDef);
            await this.rememberAppliedDefault(agent.id, hostDef);
          } catch {
            // Ignore.
          }
        }
      }
    }
  }

  /**
   * Read the host's current `agentDefaultModel.currentSelection()`.
   */
  getHostDefaultModel() {
    try {
      const svc = this.ctx.get?.('agentDefaultModel');
      const cur = svc?.currentSelection?.();
      return normalizeSelection(cur);
    } catch {
      return null;
    }
  }

  /**
   * List registered workspaces from `ctx.workspaceRegistry`.
   */
  listWorkspaces() {
    const registry = this.ctx.get?.('workspaceRegistry');
    if (!registry || typeof registry.list !== 'function') return [];
    try {
      return registry.list().map((ws) => ({
        id: ws.id,
        title: ws.title,
        path: ws.path,
      }));
    } catch {
      return [];
    }
  }

  /**
   * List scheduled tasks from `ctx.schedule`.
   */
  async listSchedules() {
    const scheduleSvc = this.ctx.get?.('schedule');
    if (!scheduleSvc || typeof scheduleSvc.catalog !== 'function') return [];
    try {
      const entries = await scheduleSvc.catalog();
      return Array.isArray(entries) ? entries.map(summarizeScheduleEntry) : [];
    } catch {
      return [];
    }
  }

  /**
   * Build the provider/model catalog from `ctx.modelController` or `ctx.llm`.
   */
  async getModelCatalog() {
    const modelController = this.ctx.get?.('modelController');
    if (modelController && typeof modelController.catalog === 'function') {
      try {
        return await modelController.catalog();
      } catch {
        // Fall back to direct llm inspection.
      }
    }

    const llm = this.ctx.get?.('llm');
    if (!llm || typeof llm.listProviders !== 'function') {
      return { groups: [], failures: [], defaultSelection: this.getHostDefaultModel() };
    }

    const providers = llm.listProviders();
    const groups = [];
    const failures = [];
    for (const provider of providers) {
      try {
        const models = await llm.listModels(provider.id);
        const entries = [];
        for (const model of models) {
          let reasoning;
          try {
            const info = await llm.resolveModelInfo(provider.id, model.id);
            if (info?.reasoning) {
              reasoning = {
                efforts: (info.reasoning.efforts ?? []).map((e) => ({
                  id: e.id,
                  name: e.name,
                  ...(e.description ? { description: e.description } : {}),
                })),
                ...(info.reasoning.defaultEffort ? { defaultEffort: info.reasoning.defaultEffort } : {}),
              };
            }
          } catch {
            // Optional reasoning metadata.
          }
          entries.push({
            id: model.id,
            name: model.name || model.id,
            ...(reasoning ? { reasoning } : {}),
          });
        }
        if (entries.length > 0) {
          groups.push({ id: provider.id, name: provider.name || provider.id, models: entries });
        }
      } catch (err) {
        failures.push({
          id: provider.id,
          name: provider.name || provider.id,
          message: err instanceof Error ? err.message : String(err),
        });
      }
    }

    return {
      groups,
      failures,
      defaultSelection: this.getHostDefaultModel(),
    };
  }

  /**
   * Apply any user-configured per-model `reasoning.defaultEffort` override safely.
   * Unsupported effort IDs are ignored so DSH never throws `INVALID_MODEL_REASONING`.
   * @param {any} info
   */
  applyReasoningDefaultOverride(info) {
    if (!info?.reasoning || !Array.isArray(info.reasoning.efforts)) return info;
    const key = makeModelKey(info.provider, info.id);
    if (!key) return info;
    const cfg = this.store.getSnapshot();
    const override = cfg.modelReasoningDefaults?.[key];
    if (!override) return info;

    const supported = info.reasoning.efforts.some((e) => e?.id === override);
    if (!supported) {
      this.logWarn(
        `ignoring unsupported per-model default reasoning effort "${override}" for ${key}`,
      );
      return info;
    }

    return {
      ...info,
      reasoning: {
        ...info.reasoning,
        defaultEffort: override,
      },
    };
  }

  /**
   * Notify DSH clients (such as `ui-model-selection`) to refresh their cached model catalog.
   */
  notifyCatalogUpdated() {
    try {
      this.ctx.emit?.('llm/models-updated');
    } catch {
      // Optional event bus notification.
    }
  }

  /**
   * Return map of `{ "provider/model": originalAdapterDefaultEffort | null }`.
   */
  getAdapterDefaultEfforts() {
    return Object.fromEntries(this.adapterDefaultEfforts.entries());
  }

  /**
   * Build the full state payload for the UI.
   */
  async buildStatePayload() {
    const [catalog, schedules] = await Promise.all([
      this.getModelCatalog(),
      this.listSchedules(),
    ]);
    return {
      pluginVersion: PLUGIN_VERSION,
      config: this.store.getSnapshot(),
      hostDefault: this.getHostDefaultModel(),
      workspaces: this.listWorkspaces(),
      schedules,
      catalog,
      adapterDefaultEfforts: this.getAdapterDefaultEfforts(),
    };
  }

  /** @param {string} msg */
  logDebug(msg) {
    this.ctx.logger?.debug?.(`dsh-default-models: ${msg}`);
  }

  /** @param {string} msg */
  logWarn(msg) {
    this.ctx.logger?.warn?.(`dsh-default-models: ${msg}`);
  }
}
