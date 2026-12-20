import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Readable } from 'node:stream';
import vm from 'node:vm';

import {
  makeModelKey,
  normalizeConfig,
  normalizeSelection,
  sameSelection,
} from '../src/shared/schema.js';
import { matchWorkspaceOverride, resolveCandidates, resolvePrimary } from '../src/shared/resolver.js';
import { DefaultModelsStore } from '../src/host/store.js';
import { extractScheduleIdsFromMessage, findTasksForSession } from '../src/host/schedule-match.js';
import { DefaultModelsController } from '../src/host/controller.js';
import { API_PREFIX, createApiHandler } from '../src/host/routes.js';
import { describeInheritLabels } from '../src/client/api.js';
import { createSchedulePortalComponent } from '../src/client/schedule-portal.js';

// --- Helpers for mocking Cordis host context & HTTP req/res ---

function createMockContext({
  hostDefault = { provider: 'antigravity', model: 'gemini-4-neon' },
  workspaces = [],
  schedules = [],
  unavailableKeys = new Set(),
} = {}) {
  const listeners = new Map();
  const disposers = [];

  let currentDefault = { ...hostDefault };
  const saveLog = [];
  const agentDefaultModel = {
    currentSelection: () => ({ ...currentDefault }),
    saveSelection: async (next) => {
      saveLog.push(next);
      currentDefault = { ...next };
    },
  };

  const services = new Map([
    ['agentDefaultModel', agentDefaultModel],
    [
      'workspaceRegistry',
      {
        list: () => workspaces,
        resolveByPath: async (cwd) => workspaces.find((w) => w.path === cwd) ?? null,
      },
    ],
    [
      'schedule',
      {
        catalog: async () => schedules,
      },
    ],
    [
      'llm',
      {
        resolveCallConfig: async (sel) => {
          if (unavailableKeys.has(`${sel.provider}/${sel.model}`)) {
            throw new Error('Model unavailable');
          }
          return { ok: true };
        },
        normalizeModelInfo: (registration, model, resolved) => ({
          provider: registration.provider.id,
          id: model,
          name: resolved.name || model,
          ...(resolved.reasoning ? { reasoning: resolved.reasoning } : {}),
        }),
      },
    ],
    [
      'modelController',
      {
        catalog: async () => ({
          groups: [
            {
              id: 'antigravity',
              name: 'Antigravity',
              models: [
                {
                  id: 'gemini-4-neon',
                  name: 'Gemini 4 Neon',
                  reasoning: {
                    efforts: [
                      { id: 'low', name: 'Low' },
                      { id: 'high', name: 'High' },
                    ],
                    defaultEffort: 'high',
                  },
                },
              ],
            },
            {
              id: 'magpie',
              name: 'Magpie',
              models: [
                { id: 'zcode/GLM-5.4', name: 'GLM-5.4' },
                { id: 'kimi/k3.1-pro', name: 'Kimi K3.1 Pro' },
              ],
            },
          ],
          failures: [],
          defaultSelection: { ...currentDefault },
        }),
      },
    ],
  ]);

  const ctx = {
    logger: { debug() {}, info() {}, warn() {} },
    get(key) {
      return services.get(key);
    },
    inject(deps, cb) {
      const scope = {
        effect(fn) {
          const d = fn();
          if (typeof d === 'function') disposers.push(d);
        },
      };
      for (const dep of deps) {
        if (!services.has(dep)) return;
        scope[dep] = services.get(dep);
      }
      cb(scope);
    },
    on(event, fn) {
      if (!listeners.has(event)) listeners.set(event, []);
      listeners.get(event).push(fn);
      return () => {
        const arr = listeners.get(event) || [];
        const i = arr.indexOf(fn);
        if (i >= 0) arr.splice(i, 1);
      };
    },
    async emitSerial(event, payload) {
      for (const fn of listeners.get(event) || []) {
        await fn(payload);
      }
    },
    emitSync(event, payload) {
      for (const fn of listeners.get(event) || []) {
        fn(payload);
      }
    },
    async runWaterfall(event, arg, baseNext) {
      const fns = listeners.get(event) || [];
      let idx = 0;
      const dispatch = async () => {
        if (idx >= fns.length) return baseNext();
        const fn = fns[idx++];
        return fn(arg, dispatch);
      };
      return dispatch();
    },
    dispose() {
      for (const d of disposers) d();
    },
    _saveLog: saveLog,
    _agentDefaultModel: agentDefaultModel,
  };
  return ctx;
}

function createMockAgent({ id, cwd, origin = 'user', recorded = null, hasRequest = false } = {}) {
  let recordedSelection = recorded;
  const selectCalls = [];
  return {
    id,
    session: {
      header: { id, cwd, origin },
      requestHeader: () => (hasRequest ? { config: recordedSelection } : undefined),
    },
    model: {
      recordedSelection: () => recordedSelection,
      current: () => recordedSelection,
      select: (sel) => {
        recordedSelection = { ...sel };
        selectCalls.push({ ...sel });
      },
    },
    _selectCalls: selectCalls,
  };
}

async function invokeHandler(handler, method, subpath, body) {
  const payload = body === undefined ? '' : JSON.stringify(body);
  const req = Readable.from(payload ? [Buffer.from(payload)] : []);
  req.method = method;
  req.url = `${API_PREFIX}${subpath}`;

  let statusCode = 200;
  let headers = {};
  const chunks = [];
  const res = {
    writeHead(status, hdrs) {
      statusCode = status;
      headers = hdrs || {};
    },
    end(chunk) {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    },
  };

  await handler(req, res);
  const raw = Buffer.concat(chunks).toString('utf8');
  return { status: statusCode, headers, json: raw ? JSON.parse(raw) : null };
}

// --- Tests ---

test('schema normalization & selection equality', () => {
  assert.equal(normalizeSelection(null), null);
  assert.equal(normalizeSelection({ provider: '', model: 'm' }), null);
  assert.deepEqual(normalizeSelection({ provider: ' p ', model: ' m ', reasoningEffort: ' high ' }), {
    provider: 'p',
    model: 'm',
    reasoningEffort: 'high',
  });
  assert.equal(
    sameSelection({ provider: 'p', model: 'm' }, { provider: 'p', model: 'm', reasoningEffort: 'low' }),
    false,
  );
  assert.equal(
    sameSelection({ provider: 'p', model: 'm', reasoningEffort: 'high' }, { provider: 'p', model: 'm', reasoningEffort: 'high' }),
    true,
  );
});

test('priority resolution chain: schedule-task > schedule-default > workspace (longest prefix) > global', () => {
  const cfg = normalizeConfig({
    globalDefault: { enabled: true, selection: { provider: 'p', model: 'global-m' } },
    scheduleDefault: { selection: { provider: 'p', model: 'sched-default-m' } },
    workspaces: {
      'ws-root': { path: '/repos', selection: { provider: 'p', model: 'ws-root-m' } },
      'ws-app': { path: '/repos/app', selection: { provider: 'p', model: 'ws-app-m', reasoningEffort: 'high' } },
    },
    schedules: {
      'sched-1': { selection: { provider: 'p', model: 'task-1-m' } },
    },
  });

  // 1. Specific schedule task wins over everything
  const c1 = resolvePrimary(cfg, { isSchedule: true, taskId: 'sched-1', cwd: '/repos/app/sub' });
  assert.equal(c1.source, 'schedule-task');
  assert.equal(c1.selection.model, 'task-1-m');

  // 2. Unspecified schedule task falls back to scheduleDefault
  const c2 = resolvePrimary(cfg, { isSchedule: true, taskId: 'sched-2', cwd: '/repos/app' });
  assert.equal(c2.source, 'schedule-default');
  assert.equal(c2.selection.model, 'sched-default-m');

  // 3. Normal session in nested subdirectory matches longest workspace prefix
  const c3 = resolvePrimary(cfg, { isSchedule: false, cwd: '/repos/app/packages/web' });
  assert.equal(c3.source, 'workspace');
  assert.equal(c3.key, 'ws-app');
  assert.equal(c3.selection.model, 'ws-app-m');
  assert.equal(c3.selection.reasoningEffort, 'high');

  // 4. Normal session outside configured workspaces uses pinned global default
  const c4 = resolvePrimary(cfg, { isSchedule: false, cwd: '/other/project' });
  assert.equal(c4.source, 'global');
  assert.equal(c4.selection.model, 'global-m');

  // 5. Full candidate list preserves fallback order
  const all = resolveCandidates(cfg, { isSchedule: true, taskId: 'sched-1', cwd: '/repos/app' });
  assert.deepEqual(
    all.map((x) => x.source),
    ['schedule-task', 'schedule-default', 'workspace', 'global'],
  );

  // 6. Sibling path `/repos/app2` must NOT match `/repos/app`
  const m = matchWorkspaceOverride(cfg.workspaces, { cwd: '/repos/app2' });
  assert.equal(m.id, 'ws-root');
});

test('a workspace without its own rule follows the global default instead of inheriting the rule above it', () => {
  const cfg = normalizeConfig({
    globalDefault: { enabled: true, selection: { provider: 'p', model: 'global-m' } },
    workspaces: {
      'ws-home': { path: '/users/me', selection: { provider: 'p', model: 'home-m' } },
      'ws-app': { path: '/users/me/repos/app', selection: { provider: 'p', model: 'app-m' } },
      // A rule outlives its registration, or meets the same directory registered under a new id.
      'ws-old-site': { path: '/users/me/repos/site', selection: { provider: 'p', model: 'site-m' } },
    },
  });
  const registeredWorkspaces = [
    { id: 'ws-home', path: '/users/me' },
    { id: 'ws-app', path: '/users/me/repos/app' },
    { id: 'ws-web', path: '/users/me/repos/web' },
    { id: 'ws-site', path: '/users/me/repos/site' },
  ];
  const chain = (context) =>
    resolveCandidates(cfg, { registeredWorkspaces, ...context }).map((c) =>
      c.key ? `${c.source}:${c.key}` : c.source,
    );

  // 1. The workspace itself has no rule: the global default applies, never the rule above it.
  assert.deepEqual(chain({ workspace: { id: 'ws-web', path: '/users/me/repos/web' }, cwd: '/users/me/repos/web' }), ['global']);
  assert.equal(
    matchWorkspaceOverride(cfg.workspaces, { workspace: { id: 'ws-web', path: '/users/me/repos/web' } }),
    null,
  );

  // 2. So does a session in one of its subdirectories.
  assert.deepEqual(chain({ cwd: '/users/me/repos/web/packages/api' }), ['global']);

  // 3. A customized workspace keeps its own rule, for the directory and for subdirectories.
  assert.deepEqual(
    chain({ workspace: { id: 'ws-app', path: '/users/me/repos/app' }, cwd: '/users/me/repos/app' }),
    ['workspace:ws-app', 'global'],
  );
  assert.deepEqual(chain({ cwd: '/users/me/repos/app/packages/web' }), ['workspace:ws-app', 'global']);

  // 4. The same directory under a new id keeps the rule saved for that path.
  assert.deepEqual(
    chain({ workspace: { id: 'ws-site', path: '/users/me/repos/site' }, cwd: '/users/me/repos/site' }),
    ['workspace:ws-old-site', 'global'],
  );
  assert.deepEqual(chain({ cwd: '/users/me/repos/site/deep' }), ['workspace:ws-old-site', 'global']);

  // 5. A directory that is not a workspace itself still follows the closest registered one above it.
  assert.deepEqual(chain({ cwd: '/users/me/Downloads' }), ['workspace:ws-home', 'global']);
  assert.deepEqual(chain({ cwd: '/opt/elsewhere' }), ['global']);
});

test('schedule message framing parser handles single and batch reminders', () => {
  const single = {
    source: { kind: 'schedule' },
    content: [
      {
        type: 'text',
        text: [
          '[SCHEDULE REMINDER]',
          'This is a scheduled message from the user',
          'schedule_id_json: "schedule-abc-123"',
          'occurrence_at: 2026-12-15T12:00:00.000Z',
          'reminder_prompt_json: "run job"',
        ].join('\n'),
      },
    ],
  };
  assert.deepEqual(extractScheduleIdsFromMessage(single), ['schedule-abc-123']);

  const batch = {
    source: { kind: 'schedule' },
    content: [
      {
        type: 'text',
        text: [
          '[SCHEDULE REMINDER BATCH]',
          'This is a scheduled message from the user',
          'reminders_json: [{"schedule_id":"sched-a","occurrence_at":"t","reminder_prompt":"p1"},{"schedule_id":"sched-b","occurrence_at":"t","reminder_prompt":"p2"}]',
        ].join('\n'),
      },
    ],
  };
  assert.deepEqual(extractScheduleIdsFromMessage(batch), ['sched-a', 'sched-b']);

  // Non-schedule user messages return empty
  assert.deepEqual(
    extractScheduleIdsFromMessage({
      source: { kind: 'user' },
      content: [{ type: 'text', text: 'schedule_id_json: "fake"' }],
    }),
    [],
  );
});

test('store atomic persistence & reload', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-dm-test-'));
  try {
    const file = join(dir, 'storages', 'default-models.json');
    const store = new DefaultModelsStore(file);
    assert.equal(store.getSnapshot().globalDefault.enabled, false);

    await store.update((draft) => {
      draft.globalDefault = {
        enabled: true,
        selection: { provider: 'magpie', model: 'zcode/GLM-5.4', reasoningEffort: 'high' },
      };
      draft.workspaces['ws-1'] = {
        path: '/work/demo',
        title: 'demo',
        selection: { provider: 'antigravity', model: 'gemini-4-neon' },
      };
    });

    const store2 = new DefaultModelsStore(file);
    const snap = store2.getSnapshot();
    assert.equal(snap.globalDefault.enabled, true);
    assert.equal(snap.globalDefault.selection.model, 'zcode/GLM-5.4');
    assert.equal(snap.workspaces['ws-1'].selection.model, 'gemini-4-neon');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('controller: global lock blocks external saveSelection, workspace & schedule hooks route accurately', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-dm-ctrl-'));
  try {
    const store = new DefaultModelsStore(join(dir, 'default-models.json'));
    await store.update((d) => {
      d.globalDefault = {
        enabled: true,
        selection: { provider: 'antigravity', model: 'gemini-4-neon', reasoningEffort: 'high' },
      };
      d.scheduleDefault = {
        selection: { provider: 'magpie', model: 'zcode/GLM-5.4' },
      };
      d.workspaces['ws-1'] = {
        path: '/proj/alpha',
        title: 'alpha',
        selection: { provider: 'magpie', model: 'kimi/k3.1-pro' },
      };
      d.schedules['sched-special'] = {
        title: 'Special Job',
        selection: { provider: 'antigravity', model: 'gemini-4-neon', reasoningEffort: 'low' },
      };
    });

    const ctx = createMockContext({
      hostDefault: { provider: 'antigravity', model: 'gemini-4-neon' },
      workspaces: [{ id: 'ws-1', path: '/proj/alpha', title: 'alpha' }],
      schedules: [
        {
          record: { id: 'sched-special', title: 'Special Job', kind: 'rrule' },
          status: 'active',
          target: { kind: 'session', sessionId: 'sess-reused' },
        },
        {
          record: { id: 'sched-general', title: 'General Job', kind: 'rrule' },
          status: 'active',
          pendingDelivery: { targetSessionId: 'sess-new-sched' },
          target: { kind: 'new', create: { cwd: '/proj/alpha' } },
        },
      ],
    });

    const controller = new DefaultModelsController(ctx, store);
    controller.mount();

    // 1. External selectModel attempting to overwrite agentDefaultModel is blocked
    const beforeCount = ctx._saveLog.length;
    await ctx._agentDefaultModel.saveSelection({ provider: 'magpie', model: 'kimi/k3.1-pro' });
    assert.equal(ctx._saveLog.length, beforeCount);

    // 2. Blank session in workspace ws-1 gets workspace default
    const wsAgent = createMockAgent({ id: 'sess-ws-1', cwd: '/proj/alpha' });
    await ctx.emitSerial('agent/created', { agent: wsAgent, source: 'create' });
    assert.deepEqual(wsAgent.model.current(), { provider: 'magpie', model: 'kimi/k3.1-pro' });

    // 3. Existing non-blank session is NOT overwritten on agent/created
    const existingAgent = createMockAgent({
      id: 'sess-old',
      cwd: '/proj/alpha',
      recorded: { provider: 'antigravity', model: 'gemini-4-neon' },
      hasRequest: true,
    });
    await ctx.emitSerial('agent/created', { agent: existingAgent, source: 'resume' });
    assert.equal(existingAgent._selectCalls.length, 0);

    // 4. Subagent is NOT touched
    const subAgent = createMockAgent({ id: 'sess-sub', cwd: '/proj/alpha', origin: 'subagent' });
    await ctx.emitSerial('agent/created', { agent: subAgent, source: 'create' });
    assert.equal(subAgent._selectCalls.length, 0);

    // 5. Fresh schedule session gets scheduleDefault (beats workspace default)
    const schedFreshAgent = createMockAgent({ id: 'sess-new-sched', cwd: '/proj/alpha' });
    await ctx.emitSerial('agent/created', { agent: schedFreshAgent, source: 'create' });
    assert.deepEqual(schedFreshAgent.model.current(), { provider: 'magpie', model: 'zcode/GLM-5.4' });

    // 6. Reused session triggered by sched-special via schedule/resolve-agent gets task-specific override
    const reusedAgent = createMockAgent({
      id: 'sess-reused',
      cwd: '/proj/alpha',
      recorded: { provider: 'magpie', model: 'kimi/k3.1-pro' },
      hasRequest: true,
    });
    await ctx.runWaterfall('schedule/resolve-agent', 'sess-reused', async () => reusedAgent);
    assert.deepEqual(reusedAgent.model.current(), {
      provider: 'antigravity',
      model: 'gemini-4-neon',
      reasoningEffort: 'low',
    });

    // 7. Synchronous refinement via agent/inbox/inserted picks exact task from framing
    const sharedAgent = createMockAgent({
      id: 'sess-shared',
      cwd: '/proj/alpha',
      recorded: { provider: 'magpie', model: 'kimi/k3.1-pro' },
      hasRequest: true,
    });
    ctx.emitSync('agent/inbox/inserted', {
      agent: sharedAgent,
      message: {
        source: { kind: 'schedule' },
        content: [{ type: 'text', text: '[SCHEDULE REMINDER]\nschedule_id_json: "sched-special"' }],
      },
    });
    assert.deepEqual(sharedAgent.model.current(), {
      provider: 'antigravity',
      model: 'gemini-4-neon',
      reasoningEffort: 'low',
    });

    // 8. Disposing restores original agentDefaultModel.saveSelection
    ctx.dispose();
    await ctx._agentDefaultModel.saveSelection({ provider: 'magpie', model: 'kimi/k3.1-pro' });
    assert.equal(ctx._agentDefaultModel.currentSelection().model, 'kimi/k3.1-pro');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('controller falls back gracefully when top candidate model is unavailable', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-dm-fb-'));
  try {
    const store = new DefaultModelsStore(join(dir, 'default-models.json'));
    await store.update((d) => {
      d.globalDefault = {
        enabled: true,
        selection: { provider: 'magpie', model: 'zcode/GLM-5.4' },
      };
      d.workspaces['ws-1'] = {
        path: '/proj/alpha',
        selection: { provider: 'deleted-provider', model: 'gone-model' },
      };
    });

    const ctx = createMockContext({
      workspaces: [{ id: 'ws-1', path: '/proj/alpha', title: 'alpha' }],
      unavailableKeys: new Set(['deleted-provider/gone-model']),
    });
    const controller = new DefaultModelsController(ctx, store);
    controller.mount();

    const agent = createMockAgent({ id: 'sess-fb', cwd: '/proj/alpha' });
    await ctx.emitSerial('agent/created', { agent, source: 'create' });
    assert.deepEqual(agent.model.current(), { provider: 'magpie', model: 'zcode/GLM-5.4' });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('controller: an uncustomized workspace follows the global default, not the rule of a workspace above it', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-dm-ws-'));
  try {
    const store = new DefaultModelsStore(join(dir, 'default-models.json'));
    const globalModel = { provider: 'antigravity', model: 'gemini-4-neon', reasoningEffort: 'high' };
    const homeModel = { provider: 'magpie', model: 'kimi/k3.1-pro' };
    await store.update((d) => {
      d.globalDefault = { enabled: true, selection: { ...globalModel } };
      d.workspaces['ws-home'] = { path: '/users/me', title: 'home', selection: { ...homeModel } };
    });

    const ctx = createMockContext({
      workspaces: [
        { id: 'ws-home', path: '/users/me', title: 'home' },
        { id: 'ws-web', path: '/users/me/repos/web', title: 'web' },
      ],
    });
    const controller = new DefaultModelsController(ctx, store);
    controller.mount();

    // 1. A new session in the uncustomized workspace gets the global default.
    const webAgent = createMockAgent({ id: 'sess-web', cwd: '/users/me/repos/web' });
    await ctx.emitSerial('agent/created', { agent: webAgent, source: 'create' });
    assert.deepEqual(webAgent.model.current(), globalModel);

    // 2. So does a new session in a subdirectory of that workspace.
    const nestedAgent = createMockAgent({ id: 'sess-nested', cwd: '/users/me/repos/web/packages/api' });
    await ctx.emitSerial('agent/created', { agent: nestedAgent, source: 'create' });
    assert.deepEqual(nestedAgent.model.current(), globalModel);

    // 3. A directory that is not a workspace itself follows the closest one above it.
    const downloadsAgent = createMockAgent({ id: 'sess-downloads', cwd: '/users/me/Downloads' });
    await ctx.emitSerial('agent/created', { agent: downloadsAgent, source: 'create' });
    assert.deepEqual(downloadsAgent.model.current(), homeModel);

    // 4. Re-resolving the upper workspace's rule leaves the other workspace's blank sessions untouched.
    const homeAgent = createMockAgent({ id: 'sess-home', cwd: '/users/me' });
    await ctx.emitSerial('agent/created', { agent: homeAgent, source: 'create' });
    assert.deepEqual(homeAgent.model.current(), homeModel);
    homeAgent._selectCalls.length = 0;
    webAgent._selectCalls.length = 0;
    nestedAgent._selectCalls.length = 0;
    await controller.refreshBlankLiveSessions('ws-home');
    assert.equal(homeAgent._selectCalls.length, 1);
    assert.equal(webAgent._selectCalls.length, 0);
    assert.equal(nestedAgent._selectCalls.length, 0);

    // 5. The synchronous schedule path resolves the workspace the same way.
    const scheduleAgent = createMockAgent({ id: 'sess-sched-web', cwd: '/users/me/repos/web' });
    ctx.emitSync('agent/inbox/inserted', {
      agent: scheduleAgent,
      message: {
        source: { kind: 'schedule' },
        content: [{ type: 'text', text: '[SCHEDULE REMINDER]\nschedule_id_json: "sched-none"' }],
      },
    });
    assert.deepEqual(scheduleAgent.model.current(), globalModel);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('resolution preview resolves a workspace the way live sessions do', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-dm-preview-'));
  try {
    const store = new DefaultModelsStore(join(dir, 'default-models.json'));
    await store.update((d) => {
      d.globalDefault = { enabled: true, selection: { provider: 'antigravity', model: 'gemini-4-neon' } };
      d.workspaces['ws-home'] = { path: '/users/me', selection: { provider: 'magpie', model: 'kimi/k3.1-pro' } };
    });
    const ctx = createMockContext({
      workspaces: [
        { id: 'ws-home', path: '/users/me', title: 'home' },
        { id: 'ws-web', path: '/users/me/repos/web', title: 'web' },
      ],
    });
    const handler = createApiHandler(new DefaultModelsController(ctx, store), store);

    const own = await invokeHandler(handler, 'POST', '/resolve', {
      workspaceId: 'ws-web',
      cwd: '/users/me/repos/web',
    });
    assert.equal(own.status, 200);
    assert.equal(own.json.primary.source, 'global');

    const nested = await invokeHandler(handler, 'POST', '/resolve', { cwd: '/users/me/repos/web/src' });
    assert.equal(nested.json.primary.source, 'global');

    const unregistered = await invokeHandler(handler, 'POST', '/resolve', { cwd: '/users/me/Downloads' });
    assert.equal(unregistered.json.primary.source, 'workspace');
    assert.equal(unregistered.json.primary.key, 'ws-home');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('HTTP API handler supports full CRUD and resolution preview', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-dm-api-'));
  try {
    const store = new DefaultModelsStore(join(dir, 'default-models.json'));
    const ctx = createMockContext({
      workspaces: [{ id: 'ws-1', path: '/proj/alpha', title: 'alpha' }],
      schedules: [{ record: { id: 'sched-1', title: 'Daily Sync', kind: 'rrule' }, status: 'active', target: { kind: 'new', create: { cwd: '/proj/alpha' } } }],
    });
    const controller = new DefaultModelsController(ctx, store);
    controller.mount();
    const handler = createApiHandler(controller, store);

    // GET /state
    const r0 = await invokeHandler(handler, 'GET', '/state');
    assert.equal(r0.status, 200);
    assert.equal(r0.json.ok, true);
    assert.equal(r0.json.workspaces.length, 1);
    assert.equal(r0.json.schedules.length, 1);

    // POST /global
    const r1 = await invokeHandler(handler, 'POST', '/global', {
      enabled: true,
      selection: { provider: 'antigravity', model: 'gemini-4-neon', reasoningEffort: 'high' },
    });
    assert.equal(r1.status, 200);
    assert.equal(r1.json.config.globalDefault.enabled, true);

    // POST /workspace
    const r2 = await invokeHandler(handler, 'POST', '/workspace', {
      workspaceId: 'ws-1',
      selection: { provider: 'magpie', model: 'kimi/k3.1-pro' },
    });
    assert.equal(r2.status, 200);
    assert.equal(r2.json.config.workspaces['ws-1'].path, '/proj/alpha');

    // POST /schedule-default
    const r3 = await invokeHandler(handler, 'POST', '/schedule-default', {
      selection: { provider: 'magpie', model: 'zcode/GLM-5.4' },
    });
    assert.equal(r3.status, 200);
    assert.equal(r3.json.config.scheduleDefault.selection.model, 'zcode/GLM-5.4');

    // POST /schedule
    const r4 = await invokeHandler(handler, 'POST', '/schedule', {
      taskId: 'sched-1',
      selection: { provider: 'antigravity', model: 'gemini-4-neon', reasoningEffort: 'low' },
    });
    assert.equal(r4.status, 200);
    assert.equal(r4.json.config.schedules['sched-1'].title, 'Daily Sync');

    // POST /resolve
    const r5 = await invokeHandler(handler, 'POST', '/resolve', {
      isSchedule: true,
      taskId: 'sched-1',
      cwd: '/proj/alpha',
    });
    assert.equal(r5.status, 200);
    assert.equal(r5.json.primary.source, 'schedule-task');

    // Clear workspace override
    const r6 = await invokeHandler(handler, 'POST', '/workspace', {
      workspaceId: 'ws-1',
      selection: null,
    });
    assert.equal(r6.status, 200);
    assert.equal(r6.json.config.workspaces['ws-1'], undefined);

    // GET /state includes pluginVersion matching package.json
    const rState = await invokeHandler(handler, 'GET', '/state');
    assert.equal(rState.status, 200);
    assert.match(rState.json.pluginVersion, /^\d+\.\d+\.\d+/);

    // POST /model-reasoning — set and clear per-model default reasoning effort
    const rMr1 = await invokeHandler(handler, 'POST', '/model-reasoning', {
      provider: 'magpie',
      model: 'zcode/GLM-5.4',
      effort: 'high',
    });
    assert.equal(rMr1.status, 200);
    assert.equal(rMr1.json.config.modelReasoningDefaults['magpie/zcode/GLM-5.4'], 'high');

    const rMr2 = await invokeHandler(handler, 'POST', '/model-reasoning', {
      provider: 'magpie',
      model: 'zcode/GLM-5.4',
      effort: null,
    });
    assert.equal(rMr2.status, 200);
    assert.equal(rMr2.json.config.modelReasoningDefaults['magpie/zcode/GLM-5.4'], undefined);

    // Legacy '__unset__' payload clears override rather than persisting a dead value
    await invokeHandler(handler, 'POST', '/model-reasoning', {
      provider: 'magpie',
      model: 'zcode/GLM-5.4',
      effort: 'high',
    });
    const rMrLegacy = await invokeHandler(handler, 'POST', '/model-reasoning', {
      provider: 'magpie',
      model: 'zcode/GLM-5.4',
      effort: '__unset__',
    });
    assert.equal(rMrLegacy.status, 200);
    assert.equal(rMrLegacy.json.config.modelReasoningDefaults['magpie/zcode/GLM-5.4'], undefined);

    // Invalid payload -> 400
    const r7 = await invokeHandler(handler, 'POST', '/workspace', { workspaceId: '' });
    assert.equal(r7.status, 400);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('controller overrides per-model reasoning.defaultEffort via llm.normalizeModelInfo safely', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-dm-reason-'));
  try {
    const store = new DefaultModelsStore(join(dir, 'default-models.json'));
    await store.update((d) => {
      d.modelReasoningDefaults = {
        [makeModelKey('magpie', 'zcode/GLM-5.4')]: 'high',
        [makeModelKey('antigravity', 'gemini-4-neon')]: '__unset__',
        [makeModelKey('magpie', 'kimi/k3.1-pro')]: 'nonexistent-level',
      };
    });
    assert.equal(
      store.getSnapshot().modelReasoningDefaults[makeModelKey('antigravity', 'gemini-4-neon')],
      undefined,
    );

    const ctx = createMockContext();
    const llm = ctx.get('llm');
    const origNormalize = llm.normalizeModelInfo;

    const controller = new DefaultModelsController(ctx, store);
    controller.mount();
    assert.notEqual(llm.normalizeModelInfo, origNormalize);

    // 1. Model with no adapter default gets overridden to 'high'
    const zcodeInfo = llm.normalizeModelInfo(
      { provider: { id: 'magpie' } },
      'zcode/GLM-5.4',
      {
        name: 'GLM-5.4',
        reasoning: {
          efforts: [
            { id: 'low', name: 'Low' },
            { id: 'high', name: 'High' },
            { id: 'max', name: 'Max' },
          ],
        },
      },
    );
    assert.equal(zcodeInfo.reasoning.defaultEffort, 'high');
    assert.equal(controller.getAdapterDefaultEfforts()['magpie/zcode/GLM-5.4'], null);

    // 2. Legacy '__unset__' entry is normalized away, preserving the adapter's default
    const geminiInfo = llm.normalizeModelInfo(
      { provider: { id: 'antigravity' } },
      'gemini-4-neon',
      {
        name: 'Gemini 4 Neon',
        reasoning: {
          efforts: [
            { id: 'low', name: 'Low' },
            { id: 'high', name: 'High' },
          ],
          defaultEffort: 'high',
        },
      },
    );
    assert.equal(geminiInfo.reasoning.defaultEffort, 'high');
    assert.equal(controller.getAdapterDefaultEfforts()['antigravity/gemini-4-neon'], 'high');

    // 3. Unsupported effort override is ignored gracefully (keeps adapter default)
    const kimiInfo = llm.normalizeModelInfo(
      { provider: { id: 'magpie' } },
      'kimi/k3.1-pro',
      {
        name: 'Kimi K3.1 Pro',
        reasoning: {
          efforts: [
            { id: 'low', name: 'Low' },
            { id: 'max', name: 'Max' },
          ],
          defaultEffort: 'low',
        },
      },
    );
    assert.equal(kimiInfo.reasoning.defaultEffort, 'low');

    // 4. Disposing restores original llm.normalizeModelInfo
    ctx.dispose();
    assert.equal(llm.normalizeModelInfo, origNormalize);

    // 5. Prototype method behind a Cordis traceable proxy is also patched and cleanly deleted on dispose
    class MockLlmService {
      normalizeModelInfo(registration, model, resolved) {
        return { provider: registration.provider.id, id: model, ...resolved };
      }
    }
    const rawLlm = new MockLlmService();
    const CORDIS_ORIGINAL = Symbol.for('cordis.original');
    const proxiedLlm = new Proxy(rawLlm, {
      get(target, prop, receiver) {
        if (prop === CORDIS_ORIGINAL) return target;
        const val = Reflect.get(target, prop, receiver);
        return typeof val === 'function' ? val.bind(target) : val;
      },
    });
    const proxyCtx = createMockContext();
    const origGet = proxyCtx.get;
    proxyCtx.get = (k) => (k === 'llm' ? proxiedLlm : origGet(k));
    const origInject = proxyCtx.inject;
    proxyCtx.inject = (deps, cb) => {
      if (deps.includes('llm')) {
        const disposers = [];
        const scope = {
          llm: proxiedLlm,
          effect(fn) {
            const d = fn();
            if (typeof d === 'function') disposers.push(d);
          },
        };
        cb(scope);
        const prevDispose = proxyCtx.dispose;
        proxyCtx.dispose = () => {
          for (const d of disposers) d();
          prevDispose();
        };
        return;
      }
      return origInject(deps, cb);
    };
    const controller2 = new DefaultModelsController(proxyCtx, store);
    controller2.mount();
    assert.ok(Object.prototype.hasOwnProperty.call(rawLlm, 'normalizeModelInfo'));
    const res = rawLlm.normalizeModelInfo(
      { provider: { id: 'magpie' } },
      'zcode/GLM-5.4',
      { name: 'GLM-5.4', reasoning: { efforts: [{ id: 'high', name: 'High' }] } },
    );
    assert.equal(res.reasoning.defaultEffort, 'high');
    proxyCtx.dispose();
    assert.equal(Object.prototype.hasOwnProperty.call(rawLlm, 'normalizeModelInfo'), false);
    assert.equal(rawLlm.normalizeModelInfo, MockLlmService.prototype.normalizeModelInfo);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('package metadata is ready for npm and DSH plugin manager display', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(pkg.name, 'dsh-default-models');
  assert.equal(pkg.repository.url, 'git+https://github.com/paaa2stars/dsh-default-models.git');
  assert.equal(pkg.publishConfig.access, 'public');
  assert.equal(pkg.scripts.prepack, 'node scripts/build.mjs');
  assert.equal(pkg.exports['./icon'], './icon.svg');
  assert.equal(pkg.exports['./locale/*.json'], './locale/*.json');
  assert.ok(pkg.files.includes('icon.svg'));
  assert.ok(pkg.files.includes('locale/'));

  const en = JSON.parse(readFileSync(new URL('../locale/en.json', import.meta.url), 'utf8'));
  const zh = JSON.parse(readFileSync(new URL('../locale/zh.json', import.meta.url), 'utf8'));
  assert.equal(en.meta.title, 'Default models');
  assert.equal(zh.meta.title, '默认模型');
  assert.ok(en.meta.description.length > 80);
  assert.ok(zh.meta.description.length > 80);
  // Locale copy must use the same terms as the UI it describes.
  assert.ok(!zh.meta.description.includes('推理强度'), 'locale copy should say 思考强度');
  assert.ok(!zh.meta.description.includes('服务商'), 'locale copy should say 供应商');

  const patch = readFileSync(new URL('../cordis.patch.yml', import.meta.url), 'utf8');
  assert.ok(patch.includes('name: dsh-default-models'));
  const icon = readFileSync(new URL('../icon.svg', import.meta.url), 'utf8');
  assert.ok(icon.includes('width="36" height="36" viewBox="0 0 36 36"'));
  assert.ok(!/<(style|script|text|image|foreignObject)\b/.test(icon), 'icon must be self-contained geometry');
});

/**
 * Load the built client bundle the way the DSH page does and apply it to a mock Client
 * context. `fetchImpl` stands in for the plugin API; `React` defaults to inert elements.
 */
function loadBuiltClient({ fetchImpl, React } = {}) {
  const clientCode = readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8');
  let registered = null;
  vm.runInNewContext(clientCode, {
    window: {
      __ModuleLoader__: {
        load(entry) {
          registered = entry;
        },
      },
    },
    document: {
      baseURI: 'http://127.0.0.1:3080/',
      getElementById: () => null,
      createElement: () => ({ id: '', textContent: '', remove() {} }),
      head: { appendChild() {} },
    },
    fetch: fetchImpl ?? (async () => ({ ok: true, json: async () => ({ ok: true }) })),
    URL,
  });
  assert.ok(registered, 'client.js should register via window.__ModuleLoader__.load');
  assert.equal(registered.id, 'dsh-default-models');

  const plugin = registered.factory((id) => {
    if (id === 'react') return React ?? { createElement: () => null, Fragment: Symbol('Fragment') };
    if (id === 'react-dom') return { createPortal: (x) => x };
    throw new Error(`Unexpected require: ${id}`);
  });
  assert.equal(plugin.name, 'dsh-default-models');
  assert.equal(typeof plugin.apply, 'function');

  const registeredSlots = [];
  const registeredMenus = [];
  const mockClientCtx = {
    effect(fn) {
      if (typeof fn === 'function') fn();
    },
    inject(deps, cb) {
      const scope = {
        effect(fn) {
          if (typeof fn === 'function') fn();
        },
        inject: (d2, cb2) => mockClientCtx.inject(d2, cb2),
        slots: {
          inject(slotName, fn) {
            fn();
          },
          register(meta, Component) {
            registeredSlots.push({ ...meta, Component });
            return () => {};
          },
        },
        contextMenus: {
          register(menu) {
            registeredMenus.push(menu);
            return () => {};
          },
        },
      };
      cb(scope);
    },
  };

  plugin.apply(mockClientCtx);
  return { clientCode, registeredSlots, registeredMenus };
}

test('built lib/client.js loads via window.__ModuleLoader__ and wires official UI slots', () => {
  const { clientCode, registeredSlots, registeredMenus } = loadBuiltClient();
  assert.ok(registeredSlots.some((s) => s.name === 'settings.section' && s.id === 'default-models'));
  assert.ok(registeredSlots.some((s) => s.name === 'settings.section.icon' && s.id === 'default-models'));
  assert.ok(registeredSlots.some((s) => s.name === 'shell.overlay'));
  assert.ok(registeredSlots.some((s) => s.name === 'contextMenu.icon' && s.key === 'default-models.icon'));
  const wsMenu = registeredMenus.find((m) => m.target === 'workspace' && m.id === 'default-models.workspace');
  assert.ok(wsMenu, 'workspace context menu should be registered');
  const items = wsMenu.resolve({ workspaceId: 'ws-1', displayTitle: 'alpha' });
  assert.equal(items.length, 1);
  assert.match(items[0].label, /默认模型/);
  assert.ok(Array.isArray(items[0].children) && items[0].children.length >= 2);
  // Terminology consistency checks across built client bundle
  assert.ok(clientCode.includes('供应商默认'), 'client copy should translate provider as 供应商');
  assert.ok(!clientCode.includes('服务商'), 'client copy should not mix 服务商');
  assert.ok(!clientCode.includes('推理强度'), 'client copy should use 思考强度 consistently');
  assert.ok(!clientCode.includes('已单独指定'), 'client copy should use 已自定义 consistently');
  // The row's picker already shows the chosen model, so a 「已自定义」 badge is pure repetition.
  assert.ok(!clientCode.includes("'已自定义')"), 'client should not render a redundant 已自定义 badge');
  assert.ok(!clientCode.includes('不指定（由供应商决定）'), 'client should not offer the redundant 不指定 option');
  // The workspace menu offers reasoning effort itself, and marks selection with a drawn check.
  assert.ok(!clientCode.includes('含思考强度'), 'workspace menu copy should not point reasoning effort to another window');
  assert.ok(!clientCode.includes("'✓ '"), 'menu selection should be marked by the check icon, not a text prefix');
});

// --- Workspace menu (workspace-menu.js) ---

/** Two providers, a model name they share, one model without reasoning efforts. */
const MENU_CATALOG = {
  groups: [
    {
      id: 'antigravity',
      name: 'Antigravity',
      models: [
        {
          id: 'gemini-4-neon',
          name: 'Gemini Neon',
          reasoning: {
            efforts: [
              { id: 'low', name: 'Low' },
              { id: 'high', name: 'High' },
            ],
          },
        },
        { id: 'plain-chat', name: 'Plain Chat' },
      ],
    },
    {
      id: 'magpie',
      name: 'Magpie',
      models: [
        {
          id: 'zhipu/glm-5.4',
          name: 'GLM-5.4',
          reasoning: {
            efforts: [
              { id: 'low', name: 'Low' },
              { id: 'high', name: 'High' },
              { id: 'max', name: 'Max' },
            ],
          },
        },
        {
          id: 'mirror/gemini-4-neon',
          name: 'Gemini Neon',
          reasoning: { efforts: [{ id: 'low', name: 'Low' }] },
        },
      ],
    },
  ],
};

const MARK = { blank: 'default-models.blank', check: 'default-models.check', dot: 'default-models.dot' };

/** State with one rule for the workspace the menu is opened on. */
function menuState(selection) {
  return {
    pluginVersion: '0.0.0-test',
    config: {
      version: 1,
      globalDefault: { enabled: false, selection: null },
      scheduleDefault: { selection: null },
      workspaces: selection ? { 'ws-1': { path: '/repos/alpha', title: 'alpha', selection } } : {},
      schedules: {},
      modelReasoningDefaults: {},
    },
    hostDefault: null,
    workspaces: [{ id: 'ws-1', title: 'alpha', path: '/repos/alpha' }],
    schedules: [],
    catalog: MENU_CATALOG,
    adapterDefaultEfforts: {},
  };
}

/** `[label, mark key, true?]` for each row of the 「默认模型」 submenu; `true` starts a block. */
function outline(items) {
  // Built in this realm: deepStrictEqual compares the prototypes of arrays made in the vm sandbox.
  return Array.from(items[0].children, (child) => [
    child.label,
    child.icon.key,
    ...(child.separatorBefore ? [true] : []),
  ]);
}

/**
 * Serve `state` from the plugin API, record every write, and resolve the workspace menu
 * once the client store has loaded.
 */
async function openWorkspaceMenu({ state, React } = {}) {
  const posts = [];
  const { registeredSlots, registeredMenus } = loadBuiltClient({
    React,
    fetchImpl: async (url, options = {}) => {
      if ((options.method ?? 'GET').toUpperCase() === 'POST') {
        posts.push(JSON.parse(options.body));
        return { ok: true, json: async () => ({ ok: true, config: state.config }) };
      }
      return { ok: true, json: async () => ({ ok: true, ...state }) };
    },
  });
  const wsMenu = registeredMenus.find((m) => m.target === 'workspace' && m.id === 'default-models.workspace');
  const target = { workspaceId: 'ws-1', displayTitle: 'alpha' };
  let items = wsMenu.resolve(target);
  // Before the store loads, the submenu holds only 「跟随全局默认」 and 「更多设置…」.
  for (let i = 0; i < 40 && items[0].children.length <= 2; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5));
    items = wsMenu.resolve(target);
  }
  return { items, posts, registeredSlots };
}

test('workspace menu picks a workspace default model and reasoning effort in one row', async () => {
  const { items, posts, registeredSlots } = await openWorkspaceMenu({
    state: menuState({ provider: 'magpie', model: 'zhipu/glm-5.4', reasoningEffort: 'max' }),
  });

  assert.equal(items[0].label, '默认模型 · GLM-5.4 · Max');
  // The current model leads. Its model row means the default reasoning effort; each
  // The selection names Max, so the model row itself is not the selected one.
  assert.deepEqual(outline(items), [
    ['跟随全局默认', MARK.blank],
    ['GLM-5.4', MARK.blank, true],
    ['Low', MARK.dot],
    ['High', MARK.dot],
    ['Max', MARK.check],
    ['Gemini Neon (Antigravity)', MARK.blank, true],
    ['Low', MARK.dot],
    ['High', MARK.dot],
    ['Plain Chat', MARK.blank, true],
    ['Gemini Neon (Magpie)', MARK.blank, true],
    ['Low', MARK.dot],
    ['更多设置…', MARK.blank, true],
  ]);

  // Every row has its own id and draws a mark the plugin registered.
  const marks = new Set(
    registeredSlots.filter((s) => s.name === 'contextMenu.icon').map((s) => s.key),
  );
  const actions = [items[0], ...items[0].children];
  assert.equal(new Set(actions.map((action) => action.id)).size, actions.length);
  for (const action of actions) {
    assert.ok(marks.has(action.icon.key), `「${action.label}」 should draw a registered mark`);
  }

  const children = items[0].children;
  await children[2].run();
  await children[1].run();
  await children[0].run();
  assert.deepEqual(
    posts.map((body) => body.selection),
    [
      { provider: 'magpie', model: 'zhipu/glm-5.4', reasoningEffort: 'low' },
      { provider: 'magpie', model: 'zhipu/glm-5.4' },
      null,
    ],
  );
  assert.equal(posts[0].workspaceId, 'ws-1');
  assert.equal(posts[0].title, 'alpha');
  assert.equal(posts[0].path, '/repos/alpha');

  // A rejected save reaches the menu, which reports it instead of closing silently.
  for (const child of children.slice(0, -1)) assert.equal(child.failureLabel, '设置工作区默认模型失败');
});

test('workspace menu marks 跟随全局默认 and keeps catalog order while nothing is selected', async () => {
  const { items } = await openWorkspaceMenu({ state: menuState(null) });
  assert.equal(items[0].label, '默认模型 · 跟随全局');
  assert.deepEqual(outline(items), [
    ['跟随全局默认', MARK.check],
    ['Gemini Neon (Antigravity)', MARK.blank, true],
    ['Low', MARK.dot],
    ['High', MARK.dot],
    ['Plain Chat', MARK.blank, true],
    ['GLM-5.4', MARK.blank, true],
    ['Low', MARK.dot],
    ['High', MARK.dot],
    ['Max', MARK.dot],
    ['Gemini Neon (Magpie)', MARK.blank, true],
    ['Low', MARK.dot],
    ['更多设置…', MARK.blank, true],
  ]);
});

test('workspace menu lists every effort up to 60 rows, then only those of the current model', async () => {
  /** One provider offering `count` models that share `effortCount` reasoning efforts. */
  const wideCatalog = (count, effortCount) => ({
    groups: [
      {
        id: 'p',
        name: 'P',
        models: Array.from({ length: count }, (_, i) => ({
          id: `m${i}`,
          name: `M${i}`,
          reasoning: {
            efforts: Array.from({ length: effortCount }, (_, e) => ({ id: `e${e}`, name: `E${e}` })),
          },
        })),
      },
    ],
  });
  const selection = { provider: 'p', model: 'm5', reasoningEffort: 'e1' };
  const effortRows = ['E0', 'E1', 'E2', 'E3'].map((name) => [name, MARK.dot]);
  effortRows[1][1] = MARK.check;
  const otherModels = (count) =>
    Array.from({ length: count }, (_, i) => `M${i}`).filter((name) => name !== 'M5');

  // 12 models × (1 model row + 4 effort rows) = 60 rows: still fully expanded.
  const full = await openWorkspaceMenu({
    state: { ...menuState(selection), catalog: wideCatalog(12, 4) },
  });
  const expanded = [['跟随全局默认', MARK.blank]];
  for (const name of ['M5', ...otherModels(12)]) {
    // The current selection names effort E1, so the model row itself is not selected.
    expanded.push([name, MARK.blank, true]);
    for (const effort of ['E0', 'E1', 'E2', 'E3']) {
      // Only the current model has a selected effort.
      expanded.push([effort, name === 'M5' && effort === 'E1' ? MARK.check : MARK.dot]);
    }
  }
  expanded.push(['更多设置…', MARK.blank, true]);
  assert.deepEqual(outline(full.items), expanded);

  // One model more: the other models keep a single row in one block.
  const compact = await openWorkspaceMenu({
    state: { ...menuState(selection), catalog: wideCatalog(13, 4) },
  });
  assert.deepEqual(outline(compact.items), [
    ['跟随全局默认', MARK.blank],
    ['M5', MARK.blank, true],
    ...effortRows,
    ...otherModels(13).map((name, i) => [name, MARK.blank, ...(i === 0 ? [true] : [])]),
    ['更多设置…', MARK.blank, true],
  ]);
});

test('workspace menu marks reuse the native menu check artwork', () => {
  const treeReact = {
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    Fragment: Symbol('Fragment'),
  };
  const { registeredSlots } = loadBuiltClient({ React: treeReact });
  const mark = (key) =>
    registeredSlots.find((s) => s.name === 'contextMenu.icon' && s.key === key).Component();

  const check = mark(MARK.check);
  assert.equal(check.type, 'svg');
  assert.equal(check.props.strokeWidth, 1);
  assert.deepEqual(
    check.children.map((node) => node.type),
    ['path'],
  );
  assert.equal(
    check.children[0].props.d,
    'M2.25 8.5L5.49732 11.7473C5.90519 12.1552 6.57263 12.1344 6.95426 11.7018L13.75 4',
  );
  assert.deepEqual(
    mark(MARK.dot).children.map((node) => node.type),
    ['circle'],
  );
  assert.deepEqual(mark(MARK.blank).children, []);
});

test('describeInheritLabels reflects fallback chain consistently', () => {
  const catalog = {
    groups: [
      {
        id: 'deepseek',
        name: 'DeepSeek',
        models: [
          {
            id: 'v4',
            name: 'V4',
            reasoning: {
              efforts: [
                { id: 'low', name: '低' },
                { id: 'high', name: '高' },
              ],
              defaultEffort: 'high',
            },
          },
          { id: 'chat', name: 'Chat' },
        ],
      },
    ],
  };

  // Unpinned global + no schedule default
  const unpinned = describeInheritLabels({
    catalog,
    hostDefault: { provider: 'deepseek', model: 'chat' },
    config: {
      globalDefault: { enabled: false, selection: null },
      scheduleDefault: { selection: null },
    },
  });
  assert.equal(unpinned.globalUnpinned, '跟随最近使用：Chat (DeepSeek)');
  assert.equal(unpinned.workspace, '跟随全局默认：Chat (DeepSeek)');
  assert.equal(unpinned.scheduleDefault, '跟随工作区 / 全局默认');
  assert.equal(unpinned.scheduleTask, '跟随工作区 / 全局默认');

  // Pinned global (with explicit effort) + schedule default (no effort)
  const pinned = describeInheritLabels({
    catalog,
    hostDefault: { provider: 'deepseek', model: 'v4', reasoningEffort: 'high' },
    config: {
      globalDefault: {
        enabled: true,
        selection: { provider: 'deepseek', model: 'v4', reasoningEffort: 'high' },
      },
      scheduleDefault: {
        selection: { provider: 'deepseek', model: 'chat' },
      },
    },
  });
  assert.equal(pinned.globalUnpinned, '跟随最近使用');
  assert.equal(pinned.workspace, '跟随全局默认：V4 (DeepSeek) · 高');
  assert.equal(pinned.scheduleDefault, '跟随工作区 / 全局默认');
  assert.equal(pinned.scheduleTask, '跟随定时任务默认：Chat (DeepSeek)');
});

// --- Schedule page Portal (schedule-portal.js) ---

/**
 * Minimal element for the Portal's DOM needs: class-substring selectors, testid lookup,
 * `closest`, and a React-fiber key so `inspectTaskFromFiber` can find the task.
 */
class FakeEl {
  constructor(tagName, { className = '', attrs = {}, fiberProps = null } = {}) {
    this.tagName = tagName.toUpperCase();
    this.className = className;
    this.attrs = attrs;
    this.children = [];
    this.parentNode = null;
    this.isConnected = true;
    this.style = {};
    if (fiberProps) this.__reactFiber$fake = { memoizedProps: fiberProps, return: null };
  }
  setAttribute(name, value) {
    this.attrs[name] = value;
  }
  getAttribute(name) {
    return this.attrs[name] ?? null;
  }
  appendChild(child) {
    child.parentNode = this;
    this.children.push(child);
    return child;
  }
  remove() {
    if (this.parentNode) this.parentNode.children = this.parentNode.children.filter((c) => c !== this);
    this.parentNode = null;
    this.isConnected = false;
  }
  *walk() {
    yield this;
    for (const c of this.children) yield* c.walk();
  }
  matches(selector) {
    // Supports exactly the selectors schedule-portal.js uses.
    let m = selector.match(/^\[data-testid="([^"]+)"\]$/);
    if (m) return this.attrs['data-testid'] === m[1];
    m = selector.match(/^\[data-dsh-dm-mount="([^"]+)"\]$/);
    if (m) return this.attrs['data-dsh-dm-mount'] === m[1];
    m = selector.match(/^([a-z]+)?\[class\*="([^"]+)"\]$/i);
    if (m) {
      const tagOk = !m[1] || this.tagName === m[1].toUpperCase();
      return tagOk && this.className.includes(m[2]);
    }
    return false;
  }
  querySelectorAll(selector) {
    return [...this.walk()].filter((el) => el !== this || true).filter((el) => el.matches(selector));
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }
  closest(selector) {
    let cur = this;
    while (cur) {
      if (cur.matches(selector)) return cur;
      cur = cur.parentNode;
    }
    return null;
  }
}

/** Tiny hook runner for the React API surface `SchedulePortalHost` uses. */
function createFakeReact() {
  let hooks = [];
  let cursor = 0;
  let pendingEffects = [];
  const h = (type, props, ...children) => ({ type, props: { ...(props || {}), children } });
  h.Fragment = Symbol('Fragment');
  const React = {
    createElement: h,
    Fragment: h.Fragment,
    __reset() {
      hooks = [];
    },
    __runEffectCleanup() {
      for (const e of hooks) if (e?.cleanup) e.cleanup();
    },
    __render(Component) {
      cursor = 0;
      pendingEffects = [];
      const out = Component();
      // Effects run after the render commits.
      for (const fn of pendingEffects) fn();
      return out;
    },
    useSyncExternalStore(subscribe, getSnapshot) {
      return getSnapshot();
    },
    useState(init) {
      const i = cursor++;
      if (!(i in hooks)) hooks[i] = { value: typeof init === 'function' ? init() : init };
      return [
        hooks[i].value,
        (next) => {
          hooks[i].value = typeof next === 'function' ? next(hooks[i].value) : next;
        },
      ];
    },
    useRef(init) {
      const i = cursor++;
      if (!(i in hooks)) hooks[i] = { current: init };
      return hooks[i];
    },
    useCallback(fn) {
      return fn;
    },
    useEffect(fn, deps) {
      const i = cursor++;
      const prev = hooks[i];
      const changed = !prev || !deps || deps.some((d, k) => !Object.is(d, prev.deps?.[k]));
      if (changed) {
        if (prev?.cleanup) prev.cleanup();
        hooks[i] = { deps, cleanup: undefined };
        pendingEffects.push(() => {
          hooks[i].cleanup = fn();
        });
      }
    },
  };
  return React;
}

test('schedule portal mounts a 运行模型 picker in the right-Sidebar task tab (no task-manager-page)', () => {
  const React = createFakeReact();
  const ReactDOM = { createPortal: (children, container, key) => ({ children, container, key }) };

  let state = {
    status: 'ready',
    savingKey: null,
    schedules: [{ id: 'task-side', title: 'Sidebar Job', cwd: '/p' }],
    catalog: { groups: [{ id: 'p', name: 'P', models: [{ id: 'm1', name: 'M1' }] }] },
    hostDefault: null,
    config: {
      globalDefault: { enabled: false, selection: null },
      scheduleDefault: { selection: null },
      workspaces: {},
      schedules: {},
      modelReasoningDefaults: {},
    },
  };
  const setCalls = [];
  const store = {
    subscribe: () => () => {},
    getSnapshot: () => state,
    load: async () => {},
    setScheduleDefault: async (sel) => setCalls.push(['default', sel]),
    setScheduleTaskDefault: async (id, sel) => setCalls.push([id, sel]),
  };
  const ModelPicker = () => null;

  // The right-Sidebar task tab: a TaskDetail editor with NO `[data-testid="task-manager-page"]` ancestor.
  const tabBody = new FakeEl('div', { className: 'CDG4uW_tabBody' });
  const editor = new FakeEl('fieldset', {
    className: 'CDG4uW_taskEditor',
    fiberProps: { task: { id: 'task-side', title: 'Sidebar Job' }, hostActions: {}, loadHistory() {}, onDelete() {} },
  });
  tabBody.appendChild(editor);
  const body = new FakeEl('body');
  body.appendChild(tabBody);

  const prevDoc = globalThis.document;
  const prevWindow = globalThis.window;
  const prevRAF = globalThis.requestAnimationFrame;
  globalThis.document = {
    body,
    querySelector: (s) => body.querySelector(s),
    querySelectorAll: (s) => body.querySelectorAll(s),
    createElement: (tag) => new FakeEl(tag),
  };
  globalThis.MutationObserver = class {
    constructor() {}
    observe() {}
    disconnect() {}
  };
  globalThis.window = { requestAnimationFrame: (fn) => fn(), cancelAnimationFrame() {} };
  globalThis.requestAnimationFrame = (fn) => fn();

  try {
    const SchedulePortalHost = createSchedulePortalComponent(React, ReactDOM, store, ModelPicker);
    let tree = React.__render(SchedulePortalHost);
    // The MutationObserver effect has run `scan()` synchronously (rAF stub is sync) and queued
    // a state update; render again to commit the discovered mounts.
    tree = React.__render(SchedulePortalHost);

    const editorPortals = tree.props.children.filter((p) => p?.container?.getAttribute?.('data-dsh-dm-mount') === 'schedule-editor');
    assert.equal(editorPortals.length, 1, 'the Sidebar tab editor should get a 运行模型 picker');
    assert.equal(editorPortals[0].container.parentNode, editor, 'picker is portaled into that editor fieldset');
    // No page header picker without the main page.
    assert.equal(tree.props.children.filter((p) => p?.container?.getAttribute?.('data-dsh-dm-mount') === 'schedule-header').length, 0);
    // Bound to the Sidebar task, and saving targets that task id.
    const picker = editorPortals[0].children.props.children.find((c) => c?.type === ModelPicker);
    assert.ok(picker, 'editor portal renders a ModelPicker');
    picker.props.onChange({ provider: 'p', model: 'm1' });
    assert.deepEqual(setCalls, [['task-side', { provider: 'p', model: 'm1' }]]);

    React.__runEffectCleanup();
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWindow;
    globalThis.requestAnimationFrame = prevRAF;
    delete globalThis.MutationObserver;
  }
});

test('schedule portal keeps the page header, and gives the page and Sidebar tab separate pickers when both are open', () => {
  const React = createFakeReact();
  const ReactDOM = { createPortal: (children, container, key) => ({ children, container, key }) };
  const state = {
    status: 'ready',
    savingKey: null,
    schedules: [
      { id: 'task-page', title: 'Page Job', cwd: '/p' },
      { id: 'task-side', title: 'Sidebar Job', cwd: '/p' },
    ],
    catalog: { groups: [{ id: 'p', name: 'P', models: [{ id: 'm1', name: 'M1' }] }] },
    hostDefault: null,
    config: {
      globalDefault: { enabled: false, selection: null },
      scheduleDefault: { selection: null },
      workspaces: {},
      schedules: {},
      modelReasoningDefaults: {},
    },
  };
  const setCalls = [];
  const store = {
    subscribe: () => () => {},
    getSnapshot: () => state,
    load: async () => {},
    setScheduleDefault: async (sel) => setCalls.push(['default', sel]),
    setScheduleTaskDefault: async (id, sel) => setCalls.push([id, sel]),
  };
  const ModelPicker = () => null;

  // Main page: heading + its detail column, with a task selected in the list.
  const page = new FakeEl('section', { attrs: { 'data-testid': 'task-manager-page' } });
  const heading = new FakeEl('div', { className: 'CDG4uW_pageHeading' });
  const row = new FakeEl('button', { className: 'CDG4uW_selectedRow' });
  row.appendChild(new FakeEl('span', { className: 'CDG4uW_rowTitle' }));
  const pageEditor = new FakeEl('fieldset', {
    className: 'CDG4uW_taskEditor',
    fiberProps: { task: { id: 'task-page', title: 'Page Job' }, hostActions: {}, onDelete() {} },
  });
  page.appendChild(heading);
  page.appendChild(row);
  page.appendChild(pageEditor);
  // Right-Sidebar tab for a different task, open at the same time.
  const tabBody = new FakeEl('div', { className: 'CDG4uW_tabBody' });
  const sideEditor = new FakeEl('fieldset', {
    className: 'CDG4uW_taskEditor',
    fiberProps: { task: { id: 'task-side', title: 'Sidebar Job' }, hostActions: {}, onDelete() {} },
  });
  tabBody.appendChild(sideEditor);
  const body = new FakeEl('body');
  body.appendChild(page);
  body.appendChild(tabBody);

  const prevDoc = globalThis.document;
  const prevWindow = globalThis.window;
  const prevRAF = globalThis.requestAnimationFrame;
  globalThis.document = {
    body,
    querySelector: (s) => body.querySelector(s),
    querySelectorAll: (s) => body.querySelectorAll(s),
    createElement: (tag) => new FakeEl(tag),
  };
  globalThis.MutationObserver = class {
    observe() {}
    disconnect() {}
  };
  globalThis.window = { requestAnimationFrame: (fn) => fn(), cancelAnimationFrame() {} };

  try {
    const SchedulePortalHost = createSchedulePortalComponent(React, ReactDOM, store, ModelPicker);
    React.__render(SchedulePortalHost);
    const tree = React.__render(SchedulePortalHost);
    const mount = (name) => tree.props.children.filter((p) => p?.container?.getAttribute?.('data-dsh-dm-mount') === name);

    assert.equal(mount('schedule-header').length, 1, 'page header still gets the schedule-wide picker');
    const editors = mount('schedule-editor');
    assert.equal(editors.length, 2, 'one picker per open editor (page + Sidebar tab)');
    assert.deepEqual(editors.map((p) => p.container.parentNode), [pageEditor, sideEditor]);
    assert.equal(new Set(editors.map((p) => p.key)).size, 2, 'the two portals carry distinct React keys');

    // Changing one editor saves only its own task.
    const pickerOf = (portal) => portal.children.props.children.find((c) => c?.type === ModelPicker);
    pickerOf(editors[1]).props.onChange({ provider: 'p', model: 'm1' });
    assert.deepEqual(setCalls, [['task-side', { provider: 'p', model: 'm1' }]]);

    React.__runEffectCleanup();
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWindow;
    globalThis.requestAnimationFrame = prevRAF;
    delete globalThis.MutationObserver;
  }
});
