/**
 * Client-side HTTP transport & reactive store for dsh-default-models.
 * Uses document.baseURI so HTTP requests stay same-origin in both Electron (dsh-app://app/)
 * and Web deployments, inheriting DSH's native authentication automatically.
 */

const API_BASE = 'dsh-default-models/api';
export const UNSET_REASONING_EFFORT = '__unset__';

export function makeClientModelKey(provider, model) {
  const p = typeof provider === 'string' ? provider.trim() : '';
  const m = typeof model === 'string' ? model.trim() : '';
  if (!p || !m) return '';
  return `${p}/${m}`;
}

function buildApiUrl(subpath) {
  const clean = subpath.startsWith('/') ? subpath.slice(1) : subpath;
  return new URL(`${API_BASE}/${clean}`, document.baseURI).href;
}

async function apiRequest(subpath, options = {}) {
  const res = await fetch(buildApiUrl(subpath), {
    credentials: 'same-origin',
    headers: {
      'content-type': 'application/json',
      ...(options.headers || {}),
    },
    ...options,
  });
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!res.ok || !data || data.ok === false) {
    throw new Error(data?.error || `HTTP ${res.status}`);
  }
  return data;
}

export function formatSelection(sel, groups) {
  if (!sel || !sel.provider || !sel.model) return '';
  let modelName = sel.model;
  let providerName = sel.provider;
  if (Array.isArray(groups)) {
    const group = groups.find((g) => g.id === sel.provider);
    if (group) {
      providerName = group.name || group.id;
      const model = Array.isArray(group.models) ? group.models.find((m) => m.id === sel.model) : undefined;
      if (model?.name) modelName = model.name;
    }
  }
  const effort = sel.reasoningEffort ? ` · ${sel.reasoningEffort}` : '';
  return `${modelName} (${providerName})${effort}`;
}

export function formatSelectionShort(sel, groups) {
  if (!sel || !sel.provider || !sel.model) return '';
  let modelName = sel.model;
  if (Array.isArray(groups)) {
    const group = groups.find((g) => g.id === sel.provider);
    const model = group?.models?.find((m) => m.id === sel.model);
    if (model?.name) modelName = model.name;
  }
  const effort = sel.reasoningEffort ? ` · ${sel.reasoningEffort}` : '';
  return `${modelName}${effort}`;
}

export function getModelInfo(sel, groups) {
  if (!sel || !Array.isArray(groups)) return null;
  const group = groups.find((g) => g.id === sel.provider);
  if (!group || !Array.isArray(group.models)) return null;
  return group.models.find((m) => m.id === sel.model) || null;
}

export function createClientStore(ctx) {
  const clientVersion = typeof __DSH_DM_VERSION__ === 'string' ? __DSH_DM_VERSION__ : '';
  let state = {
    status: 'idle', // 'idle' | 'loading' | 'ready' | 'error'
    saving: false,
    savingKey: null,
    error: null,
    clientVersion,
    hostVersion: null,
    hostOutdated: false,
    config: {
      version: 1,
      globalDefault: { enabled: false, selection: null },
      scheduleDefault: { selection: null },
      workspaces: {},
      schedules: {},
      modelReasoningDefaults: {},
    },
    hostDefault: null,
    workspaces: [],
    schedules: [],
    catalog: { groups: [], failures: [], defaultSelection: null },
    adapterDefaultEfforts: {},
    modalRequest: null, // { kind: 'workspace', workspaceId, title, path } | null
  };

  const listeners = new Set();
  let inflight = null;
  let mutationEpoch = 0;

  function emit() {
    for (const fn of listeners) {
      try {
        fn();
      } catch {
        // Isolate listener failures.
      }
    }
  }

  function setState(patch) {
    state = { ...state, ...patch };
    emit();
  }

  function formatMutationError(err, subpath) {
    const raw = err instanceof Error ? err.message : String(err);
    if (subpath === 'model-reasoning' && /unknown endpoint|404/i.test(raw)) {
      return '后台插件仍是旧版本（前端已热更新，但 DSH 后台进程尚未重启）。请完全退出（⌘Q）并重新启动 DeepSeek Harness 后再修改。';
    }
    return raw;
  }

  async function load(silent = false) {
    if (inflight) return inflight;
    if (!silent && state.status === 'idle') {
      setState({ status: 'loading', error: null });
    }
    const startEpoch = mutationEpoch;
    inflight = apiRequest('state', { method: 'GET' })
      .then((res) => {
        const hostVersion = typeof res.pluginVersion === 'string' ? res.pluginVersion : null;
        const hostOutdated = Boolean(clientVersion && hostVersion !== clientVersion);
        const keepMutatedConfig = startEpoch !== mutationEpoch;
        setState({
          status: 'ready',
          error: null,
          hostVersion,
          hostOutdated,
          ...(keepMutatedConfig ? {} : { config: res.config ?? state.config }),
          hostDefault: res.hostDefault ?? null,
          workspaces: Array.isArray(res.workspaces) ? res.workspaces : [],
          schedules: Array.isArray(res.schedules) ? res.schedules : [],
          catalog: res.catalog ?? { groups: [], failures: [], defaultSelection: null },
          adapterDefaultEfforts:
            res.adapterDefaultEfforts && typeof res.adapterDefaultEfforts === 'object'
              ? res.adapterDefaultEfforts
              : state.adapterDefaultEfforts,
        });
        return state;
      })
      .catch((err) => {
        setState({
          status: state.status === 'ready' ? 'ready' : 'error',
          error: err instanceof Error ? err.message : String(err),
        });
        throw err;
      })
      .finally(() => {
        inflight = null;
      });
    return inflight;
  }

  async function mutate(subpath, payload, opts = {}) {
    const { savingKey = subpath, optimisticConfig = null, skipReload = false } = opts;
    const prevConfig = state.config;
    mutationEpoch += 1;
    setState({
      saving: true,
      savingKey,
      error: null,
      ...(optimisticConfig ? { config: optimisticConfig } : {}),
    });
    try {
      const res = await apiRequest(subpath, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setState({
        saving: false,
        savingKey: null,
        config: res.config ?? state.config,
        ...(res.hostDefault !== undefined ? { hostDefault: res.hostDefault } : {}),
        ...(res.catalog !== undefined ? { catalog: res.catalog } : {}),
        ...(res.adapterDefaultEfforts !== undefined
          ? { adapterDefaultEfforts: res.adapterDefaultEfforts }
          : {}),
      });
      if (!skipReload) {
        // Refresh catalog/lists lightly in background to stay synced.
        load(true).catch(() => {});
      }
      return res;
    } catch (err) {
      const raw = err instanceof Error ? err.message : String(err);
      const isOldHost = subpath === 'model-reasoning' && /unknown endpoint|404/i.test(raw);
      setState({
        saving: false,
        savingKey: null,
        ...(optimisticConfig ? { config: prevConfig } : {}),
        ...(isOldHost ? { hostOutdated: true } : {}),
        error: formatMutationError(err, subpath),
      });
      throw err;
    }
  }

  // Subscribe to host change events when available.
  try {
    if (ctx?.remote && typeof ctx.remote.$on === 'function') {
      ctx.effect?.(() => ctx.remote.$on('schedule/changed', () => {
        load(true).catch(() => {});
      }));
    }
    if (typeof ctx?.on === 'function') {
      ctx.effect?.(() => ctx.on('connection/reset', () => {
        load(true).catch(() => {});
      }));
    }
  } catch {
    // Optional live refresh subscriptions.
  }

  return {
    getSnapshot() {
      return state;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    load,
    setGlobalDefault(enabled, selection) {
      return mutate('global', { enabled, selection }, { savingKey: 'global' });
    },
    setScheduleDefault(selection) {
      return mutate('schedule-default', { selection }, { savingKey: 'schedule-default' });
    },
    setWorkspaceDefault(workspaceId, selection, meta = {}) {
      return mutate(
        'workspace',
        {
          workspaceId,
          selection,
          ...(meta.path ? { path: meta.path } : {}),
          ...(meta.title ? { title: meta.title } : {}),
        },
        { savingKey: `workspace:${workspaceId}` },
      );
    },
    setScheduleTaskDefault(taskId, selection, meta = {}) {
      return mutate(
        'schedule',
        {
          taskId,
          selection,
          ...(meta.title ? { title: meta.title } : {}),
        },
        { savingKey: `schedule:${taskId}` },
      );
    },
    async setModelReasoningDefault(provider, model, effort) {
      const key = makeClientModelKey(provider, model);
      const nextEffort = effort || null;
      const nextMap = { ...(state.config.modelReasoningDefaults || {}) };
      if (key) {
        if (nextEffort) nextMap[key] = nextEffort;
        else delete nextMap[key];
      }
      const optimisticConfig = {
        ...state.config,
        modelReasoningDefaults: nextMap,
      };
      const res = await mutate(
        'model-reasoning',
        {
          provider,
          model,
          effort: nextEffort,
        },
        {
          savingKey: `reasoning:${key}`,
          optimisticConfig,
          skipReload: true,
        },
      );
      // Immediately refresh DSH's chat model picker catalog so switching models picks up the new default.
      try {
        ctx?.get?.('modelDirectories')?.catalog?.refresh?.();
      } catch {
        // Optional live catalog refresh.
      }
      return res;
    },
    openModal(modalRequest) {
      setState({ modalRequest });
    },
    closeModal() {
      setState({ modalRequest: null });
    },
  };
}
