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
  selectionKey,
} from '../src/shared/schema.js';
import { matchWorkspaceOverride, resolveCandidates, resolvePrimary } from '../src/shared/resolver.js';
import { DefaultModelsStore } from '../src/host/store.js';
import { extractScheduleIdsFromMessage, findTasksForSession } from '../src/host/schedule-match.js';
import { DefaultModelsController } from '../src/host/controller.js';
import { API_PREFIX, createApiHandler } from '../src/host/routes.js';
import { describeInheritLabels } from '../src/client/api.js';
import { attachLocale, getLocaleCode, LOCALE_STRINGS } from '../src/client/i18n.js';
import { createModelPickerComponent } from '../src/client/model-picker.js';
import { createSchedulePortalComponent } from '../src/client/schedule-portal.js';
import { buildWorkspaceCascade, createWorkspaceMenuEntry } from '../src/client/workspace-menu.js';
import { getSectionLabel, openDefaultModelsSettings } from '../src/client/settings-link.js';
import { createSettingsPanelComponent } from '../src/client/settings-panel.js';

function createMockLocaleService(initial = 'zh-CN') {
  let active = initial;
  const listeners = new Set();
  return {
    getSnapshot: () => ({ active }),
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    setActive(next) {
      active = next;
      for (const fn of listeners) fn();
    },
  };
}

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

test('controller: a blank session keeps following the defaults until it starts or a model is picked by hand', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-dm-blank-'));
  try {
    const store = new DefaultModelsStore(join(dir, 'default-models.json'));
    const gemini = { provider: 'antigravity', model: 'gemini-4-neon', reasoningEffort: 'high' };
    const glm = { provider: 'magpie', model: 'zhipu/glm-5.4', reasoningEffort: 'high' };
    const kimi = { provider: 'magpie', model: 'kimi/k3.1-pro' };
    const geminiKey = 'antigravity/gemini-4-neon@high';
    const glmKey = 'magpie/zhipu/glm-5.4@high';
    await store.update((d) => {
      d.globalDefault = { enabled: true, selection: { ...gemini } };
    });

    const ctx = createMockContext({ workspaces: [{ id: 'ws-web', path: '/users/me/repos/web', title: 'web' }] });
    const controller = new DefaultModelsController(ctx, store);
    controller.mount();
    const handler = createApiHandler(controller, store);
    const cwd = '/users/me/repos/web';
    const remembered = () => store.getSnapshot().appliedDefaults;

    // 1. A new session gets the global default, which is remembered as the one it follows.
    const live = createMockAgent({ id: 'sess-live', cwd });
    const gone = createMockAgent({ id: 'sess-gone', cwd });
    await ctx.emitSerial('agent/created', { agent: live, source: 'create' });
    await ctx.emitSerial('agent/created', { agent: gone, source: 'create' });
    assert.deepEqual(live.model.current(), gemini);
    assert.deepEqual(remembered(), { 'sess-live': geminiKey, 'sess-gone': geminiKey });

    // 2. `gone` leaves the Host (as after a restart) before the global default changes; `live` stays.
    await ctx.emitSerial('agent/disposed', { agent: gone });
    const changed = await invokeHandler(handler, 'POST', '/global', { enabled: true, selection: glm });
    assert.equal(changed.status, 200);
    assert.deepEqual(live.model.current(), glm);
    assert.deepEqual(remembered(), { 'sess-live': glmKey, 'sess-gone': geminiKey });

    // 3. Reopened from its log, `gone` still holds the old default, and picks the new one up.
    const reopened = createMockAgent({ id: 'sess-gone', cwd, recorded: gemini });
    await ctx.emitSerial('agent/created', { agent: reopened, source: 'resume' });
    assert.deepEqual(reopened.model.current(), glm);
    assert.equal(remembered()['sess-gone'], glmKey);

    // 4. A blank session from before defaults were remembered can only hold an old default.
    const legacy = createMockAgent({ id: 'sess-legacy', cwd, recorded: gemini });
    await ctx.emitSerial('agent/created', { agent: legacy, source: 'resume' });
    assert.deepEqual(legacy.model.current(), glm);

    // 5. A model picked by hand in a blank session is kept, on reopen and on a default change.
    const picked = createMockAgent({ id: 'sess-picked', cwd });
    await ctx.emitSerial('agent/created', { agent: picked, source: 'create' });
    const repicked = createMockAgent({ id: 'sess-picked', cwd, recorded: kimi });
    await ctx.emitSerial('agent/created', { agent: repicked, source: 'resume' });
    await controller.refreshBlankLiveSessions();
    assert.equal(repicked._selectCalls.length, 0);
    // A pick older than the bookkeeping cannot be told from an old default, so gives way to it.
    const oldPick = createMockAgent({ id: 'sess-old-pick', cwd, recorded: kimi });
    await ctx.emitSerial('agent/created', { agent: oldPick, source: 'resume' });
    assert.deepEqual(oldPick.model.current(), glm);

    // 6. Once a session has sent a request it is left alone, and no longer remembered.
    const started = createMockAgent({ id: 'sess-live', cwd, recorded: glm, hasRequest: true });
    await ctx.emitSerial('agent/created', { agent: started, source: 'resume' });
    await store.writeChain;
    assert.equal(started._selectCalls.length, 0);
    assert.equal(remembered()['sess-live'], undefined);

    // 7. A scheduled delivery into a session that never ran follows the defaults as well.
    const scheduled = createMockAgent({ id: 'sess-sched', cwd, recorded: gemini });
    await ctx.runWaterfall('schedule/resolve-agent', 'sess-sched', async () => scheduled);
    assert.deepEqual(scheduled.model.current(), glm);
    const reminded = createMockAgent({ id: 'sess-reminded', cwd, recorded: gemini });
    ctx.emitSync('agent/inbox/inserted', {
      agent: reminded,
      message: {
        source: { kind: 'schedule' },
        content: [{ type: 'text', text: '[SCHEDULE REMINDER]\nschedule_id_json: "sched-none"' }],
      },
    });
    assert.deepEqual(reminded.model.current(), glm);

    // 8. Abandoned blank sessions leave the record oldest first.
    controller.maxTrackedSessions = 3;
    for (const id of ['sess-a', 'sess-b', 'sess-c', 'sess-d']) {
      await ctx.emitSerial('agent/created', { agent: createMockAgent({ id, cwd }), source: 'create' });
    }
    const ids = Object.keys(remembered());
    assert.equal(ids.length, 3);
    assert.deepEqual(ids, ['sess-b', 'sess-c', 'sess-d']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('config keeps the defaults applied to blank sessions and drops malformed entries', () => {
  const key = selectionKey({ provider: ' magpie ', model: ' zhipu/glm-5.4 ', reasoningEffort: 'high' });
  assert.equal(key, 'magpie/zhipu/glm-5.4@high');
  assert.equal(selectionKey({ provider: 'magpie', model: 'zhipu/glm-5.4' }), 'magpie/zhipu/glm-5.4');
  assert.equal(selectionKey(null), '');

  const cfg = normalizeConfig({
    appliedDefaults: { 'session-a': key, '': key, 'session-b': 42, 'session-c': '' },
  });
  assert.deepEqual(cfg.appliedDefaults, { 'session-a': key });

  // The record survives a save and a load, like the rules do.
  assert.deepEqual(normalizeConfig(JSON.parse(JSON.stringify(cfg))).appliedDefaults, { 'session-a': key });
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
  assert.ok(pkg.files.includes('README.md'));
  assert.ok(pkg.files.includes('README.zh-CN.md'));

  const readmeEn = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  const readmeZh = readFileSync(new URL('../README.zh-CN.md', import.meta.url), 'utf8');
  assert.ok(readmeEn.includes('[简体中文](README.zh-CN.md)'), 'English README should link to Chinese README');
  assert.ok(readmeZh.includes('[English](README.md)'), 'Chinese README should link to English README');
  assert.ok(readmeEn.includes('Settings → Default models'), 'English README should use English UI path');
  assert.ok(readmeZh.includes('设置 → 默认模型'), 'Chinese README should use Chinese UI path');

  const en = JSON.parse(readFileSync(new URL('../locale/en.json', import.meta.url), 'utf8'));
  const zh = JSON.parse(readFileSync(new URL('../locale/zh.json', import.meta.url), 'utf8'));
  assert.equal(en.meta.title, 'Default models');
  assert.equal(zh.meta.title, '默认模型');
  assert.ok(en.meta.description.length > 80);
  assert.ok(zh.meta.description.length > 80);
  assert.ok(!/[\u4e00-\u9fff]/.test(en.meta.description), 'English locale metadata should not contain Chinese');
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
function loadBuiltClient({ fetchImpl, React, localeService } = {}) {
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
      documentElement: { lang: '' },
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
    if (id === '@deepseek-ai/dsh-client-ui-primitives/client') return { MenuItemButton: () => null, MenuSurface: () => null };
    throw new Error(`Unexpected require: ${id}`);
  });
  assert.equal(plugin.name, 'dsh-default-models');
  assert.equal(typeof plugin.apply, 'function');

  const registeredSlots = [];
  const registeredMenus = [];
  const mockClientCtx = {
    get(key) {
      if (key === 'locale') return localeService ?? null;
      return null;
    },
    effect(fn) {
      if (typeof fn === 'function') fn();
    },
    inject(deps, cb) {
      const scope = {
        get: (key) => mockClientCtx.get(key),
        locale: localeService ?? undefined,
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
  const localeService = createMockLocaleService('zh-CN');
  const { clientCode, registeredSlots, registeredMenus } = loadBuiltClient({ localeService });
  // The section's label is what the Workspace menu looks for in the settings navigation.
  const section = registeredSlots.find((s) => s.name === 'settings.section' && s.id === 'default-models');
  assert.ok(section);
  assert.equal(section.label(), '默认模型');
  localeService.setActive('en-US');
  assert.equal(section.label(), 'Default models');
  localeService.setActive('ja');
  assert.equal(section.label(), 'Default models');
  localeService.setActive('zh-TW');
  assert.equal(section.label(), '默认模型');
  assert.ok(registeredSlots.some((s) => s.name === 'settings.section.icon' && s.id === 'default-models'));
  assert.ok(registeredSlots.some((s) => s.name === 'shell.overlay'));
  // The workspace menu row draws its own levels, so it is a content row of the host menu
  // rather than a `contextMenus.register` contribution, and needs the shared menu primitives.
  const entry = registeredSlots.find((s) => s.name === 'contextMenu.content' && s.key === 'workspace');
  assert.ok(entry, 'the workspace menu content row should be registered under the workspace key');
  assert.equal(typeof entry.Component, 'function');
  assert.equal(registeredMenus.length, 0, 'a nested contribution renders as rows that do nothing');
  assert.ok(clientCode.includes("require('@deepseek-ai/dsh-client-ui-primitives/client')"));
  // The menu cascades to reasoning effort and opens the settings page, so it needs no dialog.
  for (const gone of ['dsh-dm-modal', 'createWorkspaceModalComponent', '更多设置']) {
    assert.ok(!clientCode.includes(gone), `client bundle should no longer contain ${gone}`);
  }
  assert.ok(clientCode.includes('在设置中打开…'));
  assert.ok(clientCode.includes('Open in Settings…'));
  // Terminology consistency checks across built client bundle
  assert.ok(clientCode.includes('供应商默认'), 'client copy should translate provider as 供应商');
  assert.ok(!clientCode.includes('服务商'), 'client copy should not mix 服务商');
  assert.ok(!clientCode.includes('推理强度'), 'client copy should use 思考强度 consistently');
  assert.ok(!clientCode.includes('已单独指定'), 'client copy should use 已自定义 consistently');
  // The row's picker already shows the chosen model, so a 「已自定义」 badge is pure repetition.
  assert.ok(!clientCode.includes("'已自定义')"), 'client should not render a redundant 已自定义 badge');
  assert.ok(!clientCode.includes('不指定（由供应商决定）'), 'client should not offer the redundant 不指定 option');
  // The workspace menu cascades to reasoning effort, and marks selection with a drawn check.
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

/** State with one rule for the workspace the menu is opened on. */
function menuState(selection) {
  return {
    status: 'ready',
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
  };
}

test('workspace cascade rows lead each model to its efforts, starting with the default one', () => {
  const selection = { provider: 'magpie', model: 'zhipu/glm-5.4', reasoningEffort: 'max' };
  const { meta, rows, summary } = buildWorkspaceCascade(
    menuState(selection),
    {
      workspaceId: 'ws-1',
      displayTitle: 'alpha',
    },
    'zh',
  );
  assert.equal(summary, '默认模型 · GLM-5.4 · Max');
  assert.deepEqual(meta, { path: '/repos/alpha', title: 'alpha' });
  assert.deepEqual(
    rows.map((row) => [
      row.label,
      row.separatorBefore ?? false,
      row.selected ?? false,
      row.efforts?.map((effort) => [effort.label, effort.selected]),
    ]),
    [
      ['跟随全局默认', false, false, undefined],
      // A provider's first row starts a block; the current model carries the check.
      ['Gemini Neon (Antigravity)', true, false, [['默认思考强度', false], ['Low', false], ['High', false]]],
      // A model without reasoning efforts is picked outright.
      ['Plain Chat', false, false, undefined],
      ['GLM-5.4', true, true, [['默认思考强度', false], ['Low', false], ['High', false], ['Max', true]]],
      ['Gemini Neon (Magpie)', false, false, [['默认思考强度', false], ['Low', false]]],
      ['在设置中打开…', true, false, undefined],
    ],
  );
  assert.deepEqual(rows[2].selection, { provider: 'antigravity', model: 'plain-chat' });
  assert.deepEqual(rows[3].selection, { provider: 'magpie', model: 'zhipu/glm-5.4' });
  assert.deepEqual(rows[3].efforts[0].selection, { provider: 'magpie', model: 'zhipu/glm-5.4' });
  assert.deepEqual(rows[3].efforts[3].selection, selection);
  assert.equal(rows[5].settings, true);

  // Following the global default is the selected row while the workspace has no rule.
  const inherit = buildWorkspaceCascade(menuState(null), { workspaceId: 'ws-1' }, 'zh');
  assert.equal(inherit.summary, '默认模型 · 跟随全局');
  assert.equal(inherit.rows[0].selected, true);
  assert.ok(inherit.rows.slice(1).every((row) => !row.selected));
  // A rule naming effort High marks that effort, not the model row or the default one.
  const high = buildWorkspaceCascade(
    menuState({ provider: 'magpie', model: 'zhipu/glm-5.4', reasoningEffort: 'high' }),
    { workspaceId: 'ws-1' },
    'zh',
  );
  assert.deepEqual(high.rows[3].efforts.map((effort) => effort.selected), [false, false, true, false]);
  // A rule naming only the model marks its default reasoning effort.
  const bare = buildWorkspaceCascade(
    menuState({ provider: 'magpie', model: 'zhipu/glm-5.4' }),
    { workspaceId: 'ws-1' },
    'zh',
  );
  assert.deepEqual(bare.rows[3].efforts.map((effort) => effort.selected), [true, false, false, false]);
  assert.equal(bare.summary, '默认模型 · GLM-5.4');

  // English locale labels
  const enCascade = buildWorkspaceCascade(menuState(selection), { workspaceId: 'ws-1', displayTitle: 'alpha' }, 'en');
  assert.equal(enCascade.summary, 'Default model · GLM-5.4 · Max');
  assert.equal(enCascade.rows[0].label, 'Follow global default');
  assert.equal(enCascade.rows[3].efforts[0].label, 'Default reasoning effort');
  assert.equal(enCascade.rows[5].label, 'Open in Settings…');
  const enInherit = buildWorkspaceCascade(menuState(null), { workspaceId: 'ws-1' }, 'en');
  assert.equal(enInherit.summary, 'Default model · Follow global');
});

// --- Driving the menu row in a small tree ---

/**
 * State set while a DOM event runs is rendered once the outermost handler returns, as React
 * batches it; state set outside an event renders at once.
 */
const domBus = { depth: 0, queued: false, flush: () => {} };
const enterEvent = () => {
  domBus.depth += 1;
};
const exitEvent = () => {
  domBus.depth -= 1;
  if (domBus.depth === 0 && domBus.queued) {
    domBus.queued = false;
    domBus.flush();
  }
};

/** The least DOM the cascade relies on: attributes, tree relations, focus and a few selectors. */
class DomEl {
  constructor(tagName) {
    this.tagName = tagName.toUpperCase();
    this.attrs = {};
    this.handlers = {};
    this.style = { setProperty(name, value) { this[name] = value; } };
    this.children = [];
    this.text = '';
    this.parentNode = null;
  }
  setAttribute(name, value) { this.attrs[name] = String(value); }
  getAttribute(name) { return name in this.attrs ? this.attrs[name] : null; }
  /** Every row is 34px high, as in a native menu. */
  get offsetHeight() { return 34 * this.querySelectorAll('button').length; }
  get textContent() { return this.text + this.children.map((child) => child.textContent).join(''); }
  appendChild(child) {
    if (!(child instanceof DomEl)) {
      this.text += String(child);
      return child;
    }
    child.parentNode = this;
    this.children.push(child);
    return child;
  }
  *walk() {
    yield this;
    for (const child of this.children) yield* child.walk();
  }
  matches(selector) {
    const match = selector.match(/^([a-z]+)?((?:\[[^\]]+\])*)(:not\(:disabled\))?$/i);
    if (!match) throw new Error(`Unsupported selector: ${selector}`);
    if (match[1] && this.tagName !== match[1].toUpperCase()) return false;
    if (match[3] && this.getAttribute('disabled') !== null) return false;
    return (match[2].match(/\[[^\]]+\]/g) ?? []).every((part) => {
      const [, name, value] = part.match(/^\[([\w-]+)(?:="([^"]*)")?\]$/);
      return value === undefined ? this.getAttribute(name) !== null : this.getAttribute(name) === value;
    });
  }
  querySelectorAll(selector) { return [...this.walk()].filter((el) => el !== this && el.matches(selector)); }
  querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }
  closest(selector) {
    for (let cur = this; cur; cur = cur.parentNode) if (cur.matches(selector)) return cur;
    return null;
  }
  contains(node) {
    for (let cur = node; cur; cur = cur.parentNode) if (cur === this) return true;
    return false;
  }
  focus() {
    enterEvent();
    try {
      document.activeElement = this;
      this.bubble('focus', { target: this });
    } finally {
      exitEvent();
    }
  }
  click() {
    enterEvent();
    try {
      this.bubble('click', { target: this });
    } finally {
      exitEvent();
    }
  }
  /** Run a React handler on this element, as a DOM event that does not bubble would. */
  fire(type, event) {
    enterEvent();
    try {
      this.handlers[`on${type}`]?.({ target: this, ...event });
    } finally {
      exitEvent();
    }
  }
  /** Run a React handler on this element and its ancestors until one stops the event. */
  bubble(type, event = {}) {
    const name = `on${type[0].toUpperCase()}${type.slice(1)}`;
    enterEvent();
    try {
      for (let cur = this; cur; cur = cur.parentNode) {
        const payload = {
          defaultPrevented: false,
          stopped: false,
          preventDefault() { this.defaultPrevented = true; },
          stopPropagation() { this.stopped = true; },
          ...event,
          target: this,
        };
        cur.handlers[name]?.(payload);
        if (payload.stopped) return payload;
      }
      return { target: this, ...event };
    } finally {
      exitEvent();
    }
  }
}

/** `document` and `window` for one test: an active element and document-level listeners. */
function installDomGlobals() {
  const saved = {
    document: globalThis.document,
    window: globalThis.window,
    Element: globalThis.Element,
  };
  const listeners = new Map();
  globalThis.Element = DomEl;
  globalThis.document = {
    activeElement: null,
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) { listeners.get(type)?.delete(fn); },
    dispatch(type, target) {
      enterEvent();
      try {
        for (const fn of [...(listeners.get(type) ?? [])]) fn({ type, target });
      } finally {
        exitEvent();
      }
    },
  };
  globalThis.window = { matchMedia: () => ({ matches: true }) };
  return {
    document: globalThis.document,
    restore() {
      for (const [name, value] of Object.entries(saved)) {
        if (value === undefined) delete globalThis[name];
        else globalThis[name] = value;
      }
    },
  };
}

/**
 * A tiny React stand-in that drives one component tree: function components, fragments, host
 * elements and the hooks the menu row uses. A re-render keeps the host element at each tree
 * position, so focus and refs survive it, as they do in React.
 */
function createTreeReact() {
  const Fragment = Symbol('Fragment');
  const createElement = (type, props, ...children) => ({ type, props: { ...(props ?? {}), children } });
  const instances = new Map();
  const elements = new Map();
  const effects = { layout: [], passive: [] };
  let active = null;
  let dirty = false;
  let flushing = false;
  let nextId = 0;
  const changed = (a, b) => !a || !b || a.length !== b.length || a.some((v, i) => !Object.is(v, b[i]));
  const slot = () => {
    active.slots[active.cursor] ??= {};
    return active.slots[active.cursor++];
  };
  const update = (s, next) => {
    const value = typeof next === 'function' ? next(s.value) : next;
    if (!Object.is(value, s.value)) {
      s.value = value;
      if (domBus.depth > 0) domBus.queued = true;
      else if (flushing) dirty = true;
      else flush();
    }
  };
  const setEffect = (queue, fn, deps) => {
    const s = slot();
    if (!changed(s.deps, deps)) return;
    s.deps = deps;
    s.fn = fn;
    s.queue = queue;
    queue.push(s);
  };

  const React = {
    createElement,
    Fragment,
    useState(init) {
      const s = slot();
      if (!('value' in s)) s.value = typeof init === 'function' ? init() : init;
      return [s.value, (next) => update(s, next)];
    },
    useRef(init) {
      const s = slot();
      if (!('current' in s)) s.current = init;
      return s;
    },
    useMemo(fn, deps) {
      const s = slot();
      if (changed(s.deps, deps)) {
        s.deps = deps;
        s.value = fn();
      }
      return s.value;
    },
    useCallback: (fn) => fn,
    useId() {
      const s = slot();
      s.id ??= `r${(nextId += 1)}`;
      return s.id;
    },
    useLayoutEffect: (fn, deps) => setEffect(effects.layout, fn, deps),
    useEffect: (fn, deps) => setEffect(effects.passive, fn, deps),
    useSyncExternalStore: (_subscribe, getSnapshot) => getSnapshot(),
  };

  let root = null;
  let tree = null;
  let visited = new Set();
  const setRef = (ref, element) => {
    if (typeof ref === 'function') ref(element);
    else if (ref) ref.current = element;
    return ref;
  };
  function render(element, path, parent) {
    if (element === null || element === undefined || typeof element === 'boolean') return;
    if (Array.isArray(element)) {
      element.forEach((child, index) => render(child, `${path}.${index}`, parent));
      return;
    }
    if (typeof element !== 'object') {
      parent.appendChild(String(element));
      return;
    }
    const { type, props } = element;
    if (type === Fragment) {
      render(props.children, path, parent);
      return;
    }
    if (typeof type === 'function') {
      instances.get(path) ?? instances.set(path, { slots: [] });
      const instance = instances.get(path);
      visited.add(path);
      const outer = active;
      active = instance;
      instance.cursor = 0;
      const output = type(props);
      active = outer;
      // A component's output is its own position: a component it returns is another instance.
      render(output, `${path}>`, parent);
      return;
    }
    elements.get(path) ?? elements.set(path, new DomEl(type));
    const el = elements.get(path);
    visited.add(path);
    el.attrs = {};
    el.handlers = {};
    for (const [name, value] of Object.entries(props)) {
      if (name === 'children') continue;
      if (name === 'ref') {
        el.refValue = setRef(value, el);
      } else if (name === 'style') {
        // Only the keys React gave are React's; a key the component set itself stays.
        for (const key of el.styleKeys ?? []) if (!(key in value)) delete el.style[key];
        Object.assign(el.style, value);
        el.styleKeys = Object.keys(value);
      } else if (/^on[A-Z]/.test(name)) {
        if (value) el.handlers[name] = value;
      } else if (name.startsWith('aria-')) {
        // React writes `false` to an ARIA attribute as "false".
        if (value !== null && value !== undefined) el.setAttribute(name, String(value));
      } else if (value !== null && value !== undefined && value !== false) {
        el.setAttribute(name === 'className' ? 'class' : name, value === true ? '' : String(value));
      }
    }
    el.children = [];
    el.text = '';
    render(props.children, path, el);
    parent.appendChild(el);
  }
  const runEffects = (queue) => {
    // Children render after their parent, so they queued later: run them first.
    for (const s of [...queue].reverse()) {
      s.cleanup?.();
      s.cleanup = s.fn();
      s.fn = undefined;
    }
  };

  /** Render until the state stops changing. A render asked for while rendering joins the loop. */
  function flush() {
    if (flushing) {
      dirty = true;
      return root;
    }
    flushing = true;
    try {
      for (let round = 0; round < 25; round += 1) {
        dirty = false;
        visited = new Set();
        effects.layout = [];
        effects.passive = [];
        root.children = [];
        root.text = '';
        render(tree, '', root);
        // Tree positions that vanished unmount: their refs let go and their effects clean up.
        for (const [path, el] of elements) {
          if (!visited.has(path)) {
            setRef(el.refValue, null);
            elements.delete(path);
          }
        }
        for (const [path, instance] of instances) {
          if (!visited.has(path)) {
            for (const s of instance.slots) s.cleanup?.();
            instances.delete(path);
          }
        }
        runEffects(effects.layout);
        runEffects(effects.passive);
        if (!dirty) return root;
      }
      throw new Error('The tree did not settle');
    } finally {
      flushing = false;
    }
  }
  domBus.flush = flush;

  return {
    React,
    mount(element) {
      tree = element;
      root = new DomEl('root');
      return flush();
    },
  };
}

/** Menu primitives laid out like the real rows, keeping what the cascade relies on. */
function createMenuPrimitives(h) {
  const MenuItemButton = ({ onSelect, icon, selected, separatorBefore, wrapperProps, children, ...button }) =>
    h(
      'div',
      wrapperProps,
      separatorBefore ? h('div', { role: 'separator' }) : null,
      h(
        'button',
        { ...button, type: 'button', role: 'menuitem', onClick: onSelect },
        icon ? h('span', { 'data-icon': '' }, icon) : null,
        h('span', null, children),
        selected ? h('span', { 'data-check': '' }) : null,
        button['aria-haspopup'] ? h('span', { 'data-chevron': '' }) : null,
      ),
    );
  const MenuSurface = ({ children, ...props }) => h('div', props, children);
  return { MenuItemButton, MenuSurface };
}

/**
 * Mount the workspace menu row over `state`, the way the host menu does, with a store that
 * records writes. Call `restore()` when done.
 */
function openWorkspaceMenuRow({ selection = null, failSave = false, locale = 'zh-CN' } = {}) {
  attachLocale(createMockLocaleService(locale));
  const dom = installDomGlobals();
  const { React, mount } = createTreeReact();
  const store = {
    saves: [],
    reveals: [],
    subscribe: () => () => {},
    getSnapshot: () => ({ ...menuState(selection), failSave }),
    load: async () => {},
    setWorkspaceDefault: (workspaceId, picked, meta) => {
      store.saves.push({ workspaceId, selection: picked, meta });
      return failSave ? Promise.reject(new Error('save failed')) : Promise.resolve({});
    },
    requestReveal: (workspaceId) => {
      store.reveals.push(workspaceId);
    },
  };
  const notices = [];
  const events = { dismissed: 0, opened: 0 };
  const WorkspaceDefaultModelRow = createWorkspaceMenuEntry(React, createMenuPrimitives(React.createElement), store, {
    notify: (text) => notices.push(text),
    openSettings: () => {
      events.opened += 1;
      return !events.failOpen;
    },
  });
  const element = React.createElement(WorkspaceDefaultModelRow, {
    target: { kind: 'workspace', value: { workspaceId: 'ws-1', displayTitle: 'alpha' } },
    dismiss: () => {
      events.dismissed += 1;
    },
  });
  const root = mount(element);

  /** Rows listed directly by a level, in order; rows of a nested level are left out. */
  const rowsOf = (level) =>
    level.querySelectorAll('button[data-dsh-dm-casc-row]').filter((button) => button.closest('[role="menu"]') === level);
  return {
    root,
    document: dom.document,
    store,
    notices,
    events,
    restore: () => {
      attachLocale(null);
      dom.restore();
    },
    row: (label, scope = root) => scope.querySelectorAll('button').find((button) => button.textContent === label),
    levels: () => root.querySelectorAll('[role="menu"]'),
    labelsOf: (level) => rowsOf(level).map((button) => button.textContent),
    /** Rows whose leading icon is the check. */
    leadingChecksOf: (level) =>
      rowsOf(level).filter((button) => button.querySelector('[data-icon]')?.querySelector('path')),
    /** Rows that carry the trailing check of a native selected row. */
    trailingChecksOf: (level) => rowsOf(level).filter((button) => button.querySelector('[data-check]')),
    separatorsOf: (level) => level.querySelectorAll('[role="separator"]'),
    get focused() { return dom.document.activeElement; },
  };
}

test('workspace menu row opens its first level on hover, focus and click, and closes when left', (t) => {
  const menu = openWorkspaceMenuRow({ selection: { provider: 'magpie', model: 'zhipu/glm-5.4', reasoningEffort: 'max' } });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const entry = menu.row('默认模型 · GLM-5.4 · Max');
    assert.equal(entry.getAttribute('aria-haspopup'), 'menu');
    assert.equal(entry.getAttribute('aria-expanded'), 'false');
    assert.match(entry.style.anchorName, /^--dsh-dm-casc-r\d+$/);
    assert.equal(menu.levels().length, 0);

    // Hovering opens the level beside the row and leaves focus alone.
    entry.parentNode.fire('PointerEnter', { pointerType: 'mouse' });
    assert.equal(menu.levels().length, 1);
    assert.equal(entry.getAttribute('aria-expanded'), 'true');
    const [level] = menu.levels();
    assert.equal(level.getAttribute('aria-label'), '默认模型 · GLM-5.4 · Max');
    assert.equal(level.style.positionAnchor, entry.style.anchorName);
    assert.equal(level.style.visibility, undefined, 'the card shows once its height is known');
    assert.equal(level.style['--dsh-dm-casc-height'], `${34 * 6}px`);
    assert.deepEqual(menu.labelsOf(level), [
      '跟随全局默认',
      'Gemini Neon (Antigravity)',
      'Plain Chat',
      'GLM-5.4',
      'Gemini Neon (Magpie)',
      '在设置中打开…',
    ]);
    // Models with reasoning efforts open a level; the current model carries the check.
    assert.deepEqual(
      level.querySelectorAll('button[aria-haspopup="menu"]').map((button) => button.textContent),
      ['Gemini Neon (Antigravity)', 'GLM-5.4', 'Gemini Neon (Magpie)'],
    );
    assert.deepEqual(menu.leadingChecksOf(level).map((button) => button.textContent), ['GLM-5.4']);
    // A block per provider, and one before 在设置中打开….
    assert.equal(menu.separatorsOf(level).length, 3);

    // Leaving the row closes the level after the grace period.
    entry.parentNode.fire('PointerLeave', { pointerType: 'mouse' });
    t.mock.timers.tick(199);
    assert.equal(menu.levels().length, 1);
    t.mock.timers.tick(1);
    assert.equal(menu.levels().length, 0);

    // A touch pointer does not hover. A click opens the level and goes into it.
    entry.parentNode.fire('PointerEnter', { pointerType: 'touch' });
    assert.equal(menu.levels().length, 0);
    entry.focus();
    entry.click();
    assert.equal(menu.focused.textContent, '跟随全局默认');

    // Moving the pointer or the focus to another row of the host menu closes it.
    menu.document.dispatch('pointerover', new DomEl('button'));
    assert.equal(menu.levels().length, 0);
    menu.document.dispatch('focusin', new DomEl('button'));
    assert.equal(menu.levels().length, 0);

    // Reaching the row by keyboard shows its level but keeps focus on the row.
    entry.focus();
    assert.equal(menu.levels().length, 1);
    assert.equal(menu.focused, entry);
    // Entering the level again, then leaving it by pointer, closes it after the grace period too.
    entry.click();
    assert.equal(menu.focused.textContent, '跟随全局默认');
    menu.levels()[0].fire('PointerLeave', { pointerType: 'mouse' });
    t.mock.timers.tick(200);
    assert.equal(menu.levels().length, 0);
  } finally {
    menu.restore();
  }
});

test('workspace menu row cascades model › reasoning effort and saves what was picked', () => {
  const menu = openWorkspaceMenuRow({ selection: { provider: 'magpie', model: 'zhipu/glm-5.4', reasoningEffort: 'max' } });
  try {
    const entry = menu.row('默认模型 · GLM-5.4 · Max');
    entry.parentNode.fire('PointerEnter', { pointerType: 'mouse' });
    const [level] = menu.levels();

    // Hovering a model opens its efforts beside the model's row.
    const glm = menu.row('GLM-5.4', level);
    glm.parentNode.fire('PointerEnter', { pointerType: 'mouse' });
    const [, efforts] = menu.levels();
    assert.equal(efforts.getAttribute('aria-label'), 'GLM-5.4');
    assert.equal(efforts.style.positionAnchor, glm.style.anchorName);
    assert.deepEqual(menu.labelsOf(efforts), ['默认思考强度', 'Low', 'High', 'Max']);
    assert.deepEqual(menu.trailingChecksOf(efforts).map((button) => button.textContent), ['Max']);
    assert.equal(glm.getAttribute('aria-expanded'), 'true');

    // Hovering a row without efforts closes the open level instead of opening another.
    menu.row('Plain Chat', level).bubble('PointerOver');
    assert.equal(menu.levels().length, 1);
    // Hovering another model swaps the open level for its efforts.
    const mirrored = menu.row('Gemini Neon (Magpie)', level);
    mirrored.parentNode.fire('PointerEnter', { pointerType: 'mouse' });
    assert.equal(menu.levels().length, 2);
    assert.equal(menu.levels()[1].getAttribute('aria-label'), 'Gemini Neon (Magpie)');
    assert.deepEqual(menu.labelsOf(menu.levels()[1]), ['默认思考强度', 'Low']);

    // Picking an effort saves the model together with it, and closes the menu.
    glm.parentNode.fire('PointerEnter', { pointerType: 'mouse' });
    menu.row('Low', menu.levels()[1]).click();
    assert.deepEqual(menu.store.saves, [
      {
        workspaceId: 'ws-1',
        selection: { provider: 'magpie', model: 'zhipu/glm-5.4', reasoningEffort: 'low' },
        meta: { path: '/repos/alpha', title: 'alpha' },
      },
    ]);
    assert.equal(menu.events.dismissed, 1);
    // The default effort, the inherit row, and a model without efforts.
    menu.row('默认思考强度', menu.levels()[1]).click();
    menu.row('跟随全局默认', level).click();
    menu.row('Plain Chat', level).click();
    assert.deepEqual(
      menu.store.saves.map((save) => save.selection),
      [
        { provider: 'magpie', model: 'zhipu/glm-5.4', reasoningEffort: 'low' },
        { provider: 'magpie', model: 'zhipu/glm-5.4' },
        null,
        { provider: 'antigravity', model: 'plain-chat' },
      ],
    );
    assert.ok(
      menu.store.saves.every(
        (save) => save.workspaceId === 'ws-1' && save.meta.title === 'alpha' && save.meta.path === '/repos/alpha',
      ),
    );
    assert.equal(menu.events.dismissed, 4);

    // 在设置中打开… asks the settings page to show this workspace, opens it, and closes the menu.
    menu.row('在设置中打开…', level).click();
    assert.deepEqual(menu.store.reveals, ['ws-1']);
    assert.equal(menu.events.opened, 1);
    assert.equal(menu.events.dismissed, 5);
    // When the settings panel cannot be opened, the pick says so instead of asking for the row.
    menu.events.failOpen = true;
    menu.row('在设置中打开…', level).click();
    assert.deepEqual(menu.store.reveals, ['ws-1']);
    assert.deepEqual(menu.notices, ['没能打开设置，请从侧栏打开「设置 → 默认模型」']);
  } finally {
    menu.restore();
  }
});

test('workspace menu row reports a pick that could not be saved', async () => {
  const menu = openWorkspaceMenuRow({ failSave: true });
  try {
    const entry = menu.row('默认模型 · 跟随全局');
    entry.focus();
    entry.click();
    menu.row('Plain Chat', menu.levels()[0]).click();
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(menu.notices, ['设置工作区默认模型失败']);
    assert.equal(menu.events.dismissed, 1, 'the menu closes on the pick, as for a native row');
  } finally {
    menu.restore();
  }
});

test('workspace menu levels walk with the arrow keys as native submenus do', () => {
  const menu = openWorkspaceMenuRow({ selection: { provider: 'magpie', model: 'zhipu/glm-5.4', reasoningEffort: 'max' } });
  try {
    const entry = menu.row('默认模型 · GLM-5.4 · Max');
    entry.focus();
    entry.click();
    assert.equal(menu.focused.textContent, '跟随全局默认');

    // ArrowDown walks the rows of the level it was pressed in; the host menu never sees it.
    const key = (name) => menu.focused.bubble('KeyDown', { key: name });
    assert.equal(key('ArrowDown').stopped, true);
    assert.equal(menu.focused.textContent, 'Gemini Neon (Antigravity)');
    // Reaching a model row opens its efforts beside it and keeps focus on the row.
    assert.equal(menu.levels().length, 2);
    assert.equal(menu.focused.closest('[role="menu"]'), menu.levels()[0]);
    assert.equal(menu.levels()[1].getAttribute('aria-label'), 'Gemini Neon (Antigravity)');
    key('ArrowDown');
    assert.equal(menu.focused.textContent, 'Plain Chat');
    assert.equal(menu.levels().length, 1, 'a row without efforts closes the level opened before it');
    key('ArrowDown');
    assert.equal(menu.focused.textContent, 'GLM-5.4');
    assert.equal(menu.levels().length, 2);

    // ArrowRight enters the level opened beside the row.
    key('ArrowRight');
    assert.equal(menu.focused.textContent, '默认思考强度');
    assert.equal(menu.focused.closest('[role="menu"]'), menu.levels()[1]);
    assert.deepEqual(menu.trailingChecksOf(menu.levels()[1]).map((button) => button.textContent), ['Max']);
    key('ArrowDown');
    assert.equal(menu.focused.textContent, 'Low');
    key('End');
    assert.equal(menu.focused.textContent, 'Max');
    key('ArrowDown');
    assert.equal(menu.focused.textContent, '默认思考强度', 'the walk wraps around inside the level');
    key('ArrowUp');
    assert.equal(menu.focused.textContent, 'Max');

    // ArrowLeft returns to the row that opened the level, one level at a time.
    key('ArrowLeft');
    assert.equal(menu.levels().length, 1);
    assert.equal(menu.focused.textContent, 'GLM-5.4');
    key('ArrowLeft');
    assert.equal(menu.levels().length, 0);
    assert.equal(menu.focused, entry);
  } finally {
    menu.restore();
  }
});

// --- Opening the settings page (settings-link.js) ---

/**
 * `document` and animation frames for `openDefaultModelsSettings`: a settings navigation that
 * lists its rows from frame `rowsOnFrame` on, and the trigger button the shell would show.
 */
function installSettingsDom({ rowsOnFrame = 0, trigger = null, locale = 'zh-CN' } = {}) {
  attachLocale(createMockLocaleService(locale));
  const sectionLabel = getSectionLabel();
  const saved = { document: globalThis.document, requestAnimationFrame: globalThis.requestAnimationFrame };
  const frames = [];
  const clicked = [];
  const row = (label) => ({ textContent: label, click: () => clicked.push(label) });
  let frame = 0;
  globalThis.requestAnimationFrame = (callback) => {
    frames.push(callback);
  };
  globalThis.document = {
    querySelectorAll: (selector) =>
      selector === 'nav button' && frame >= rowsOnFrame
        ? [row(locale.startsWith('zh') ? '通用' : 'General'), row(sectionLabel)]
        : [],
    querySelector: () => trigger,
  };
  return {
    clicked,
    sectionLabel,
    /** Run `count` animation frames, including the ones asked for while they run. */
    tick(count = 1) {
      for (let i = 0; i < count; i += 1) {
        frame += 1;
        for (const callback of frames.splice(0)) callback();
      }
    },
    restore() {
      attachLocale(null);
      globalThis.document = saved.document;
      globalThis.requestAnimationFrame = saved.requestAnimationFrame;
    },
  };
}

test('opening the settings page runs the shell command, then chooses this section once listed', async (t) => {
  let clock = 0;
  t.mock.method(performance, 'now', () => clock);
  const dom = installSettingsDom({ rowsOnFrame: 2 });
  const invoked = [];
  let opened;
  try {
    opened = openDefaultModelsSettings({
      get: (name) =>
        name === 'shortcuts' && { registry: { invoke: (id, context) => invoked.push([id, context]) } },
    });
    assert.equal(opened, true);
    assert.deepEqual(invoked, [['settings.open', { modal: null, region: 'page', target: null }]]);
    // The navigation is not on screen yet, so nothing is chosen and later frames are asked for.
    await dom.tick(1);
    assert.deepEqual(dom.clicked, []);
    await dom.tick(2);
    assert.deepEqual(dom.clicked, [dom.sectionLabel], 'only this section is chosen, once it is listed');
  } finally {
    dom.restore();
  }
});

test('without the shell command, the settings trigger button at the sidebar foot is clicked', () => {
  const clicked = [];
  const dom = installSettingsDom({ trigger: { click: () => clicked.push('trigger') }, locale: 'en-US' });
  let opened;
  try {
    opened = openDefaultModelsSettings({ get: () => ({}) });
    dom.tick(1);
    assert.equal(opened, true);
    assert.deepEqual(clicked, ['trigger']);
    assert.deepEqual(dom.clicked, ['Default models']);
  } finally {
    dom.restore();
  }
});

test('without the shell command or the trigger button, nothing is opened and the caller is told', () => {
  const dom = installSettingsDom();
  try {
    assert.equal(openDefaultModelsSettings({ get: () => ({}) }), false);
    dom.tick(3);
    assert.deepEqual(dom.clicked, []);
  } finally {
    dom.restore();
  }
});

test('the section is left alone when the settings navigation never shows up', async (t) => {
  let clock = 0;
  t.mock.method(performance, 'now', () => clock);
  const dom = installSettingsDom({ rowsOnFrame: Infinity });
  const invoked = [];
  try {
    openDefaultModelsSettings({ get: () => ({ registry: { invoke: (id) => invoked.push(id) } }) });
    await dom.tick(3);
    // The wait is over: no further frame is asked for.
    clock = 2000;
    await dom.tick(1);
    await dom.tick(1);
    assert.deepEqual(invoked, ['settings.open']);
    assert.deepEqual(dom.clicked, []);
  } finally {
    dom.restore();
  }
});

test('the settings page lists every workspace and points out the one the menu asked for', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const React = createFakeReact();
  let state = {
    status: 'ready',
    savingKey: null,
    revealRequest: 'ws-1',
    workspaces: [
      { id: 'ws-1', title: 'alpha', path: '/repos/alpha' },
      { id: 'ws-2', title: 'beta', path: '/repos/beta' },
    ],
    schedules: [],
    catalog: { groups: [] },
    hostDefault: null,
    adapterDefaultEfforts: {},
    config: {
      version: 1,
      globalDefault: { enabled: false, selection: null },
      scheduleDefault: { selection: null },
      workspaces: {},
      schedules: {},
      modelReasoningDefaults: {},
    },
  };
  const store = {
    subscribe: () => () => {},
    getSnapshot: () => state,
    load: async () => {},
    setWorkspaceDefault: async () => {},
    setGlobalDefault: async () => {},
    setScheduleDefault: async () => {},
    setScheduleTaskDefault: async () => {},
    setModelReasoningDefault: async () => {},
    clearReveal: () => {
      state = { ...state, revealRequest: null };
    },
  };
  const scrolled = [];
  const rowOf = (id) => ({
    getAttribute: (name) => (name === 'data-dsh-dm-workspace-row' ? id : null),
    scrollIntoView: (options) => scrolled.push([id, options]),
  });
  const page = {
    querySelectorAll: (selector) => (selector === '[data-dsh-dm-workspace-row]' ? [rowOf('ws-1'), rowOf('ws-2')] : []),
  };
  const Page = createSettingsPanelComponent(React, store, () => null);
  /** Every element of the rendered tree, in order; children may nest as arrays. */
  function* elements(node) {
    if (Array.isArray(node)) {
      for (const child of node) yield* elements(child);
    } else if (node && typeof node === 'object') {
      yield node;
      yield* elements(node.props?.children ?? []);
    }
  }
  const workspaceRows = (tree) => [...elements(tree)].filter((node) => node.props?.['data-dsh-dm-workspace-row']);
  try {
    // No workspace is customized, so the folded page lists none of them.
    let tree = React.__render(Page);
    assert.deepEqual(workspaceRows(tree), []);
    // The page's element arrives through its ref, as it does on mounting.
    [...elements(tree)].find((node) => node.props?.ref).props.ref.current = page;

    tree = React.__render(Page);
    assert.deepEqual(
      workspaceRows(tree).map((node) => node.props['data-dsh-dm-workspace-row']),
      ['ws-1', 'ws-2'],
    );
    assert.deepEqual(scrolled, [['ws-1', { block: 'center' }]]);
    assert.equal(state.revealRequest, null, 'the request is spent once the row was shown');

    tree = React.__render(Page);
    assert.deepEqual(
      workspaceRows(tree).map((node) => node.props.className),
      ['dsh-dm-row dsh-dm-row-flash', 'dsh-dm-row'],
    );
    t.mock.timers.tick(2400);
    tree = React.__render(Page);
    assert.deepEqual(
      workspaceRows(tree).map((node) => node.props.className),
      ['dsh-dm-row', 'dsh-dm-row'],
    );
  } finally {
    React.__runEffectCleanup();
  }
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

  // Unpinned global + no schedule default (zh)
  const unpinned = describeInheritLabels(
    {
      catalog,
      hostDefault: { provider: 'deepseek', model: 'chat' },
      config: {
        globalDefault: { enabled: false, selection: null },
        scheduleDefault: { selection: null },
      },
    },
    'zh',
  );
  assert.equal(unpinned.globalUnpinned, '跟随最近使用：Chat (DeepSeek)');
  assert.equal(unpinned.workspace, '跟随全局默认：Chat (DeepSeek)');
  assert.equal(unpinned.scheduleDefault, '跟随工作区 / 全局默认');
  assert.equal(unpinned.scheduleTask, '跟随工作区 / 全局默认');

  // Pinned global (with explicit effort) + schedule default (no effort) (zh)
  const pinned = describeInheritLabels(
    {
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
    },
    'zh',
  );
  assert.equal(pinned.globalUnpinned, '跟随最近使用');
  assert.equal(pinned.workspace, '跟随全局默认：V4 (DeepSeek) · 高');
  assert.equal(pinned.scheduleDefault, '跟随工作区 / 全局默认');
  assert.equal(pinned.scheduleTask, '跟随定时任务默认：Chat (DeepSeek)');

  // English inherit labels
  const unpinnedEn = describeInheritLabels(
    {
      catalog,
      hostDefault: { provider: 'deepseek', model: 'chat' },
      config: {
        globalDefault: { enabled: false, selection: null },
        scheduleDefault: { selection: null },
      },
    },
    'en',
  );
  assert.equal(unpinnedEn.globalUnpinned, 'Follow recently used: Chat (DeepSeek)');
  assert.equal(unpinnedEn.workspace, 'Follow global default: Chat (DeepSeek)');
  assert.equal(unpinnedEn.scheduleDefault, 'Follow workspace / global default');
  assert.equal(unpinnedEn.scheduleTask, 'Follow workspace / global default');

  const pinnedEn = describeInheritLabels(
    {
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
    },
    'en',
  );
  assert.equal(pinnedEn.globalUnpinned, 'Follow recently used');
  assert.equal(pinnedEn.workspace, 'Follow global default: V4 (DeepSeek) · 高');
  assert.equal(pinnedEn.scheduleTask, 'Follow schedule default: Chat (DeepSeek)');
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

// --- English UI & i18n coverage ---

test('i18n dictionaries have identical keys and every UI surface renders clean English under en locale', async () => {
  assert.deepEqual(Object.keys(LOCALE_STRINGS.zh).sort(), Object.keys(LOCALE_STRINGS.en).sort());

  const localeSvc = createMockLocaleService('en-US');
  attachLocale(localeSvc);
  try {
    assert.equal(getLocaleCode(), 'en');
    assert.equal(getSectionLabel(), 'Default models');

    // Collect all rendered text + aria/title attributes from a fake React tree.
    function collectStrings(node, out = []) {
      if (node === null || node === undefined || typeof node === 'boolean') return out;
      if (typeof node === 'string' || typeof node === 'number') {
        out.push(String(node));
        return out;
      }
      if (Array.isArray(node)) {
        for (const child of node) collectStrings(child, out);
        return out;
      }
      if (typeof node === 'object') {
        if (typeof node.props?.['aria-label'] === 'string') out.push(node.props['aria-label']);
        if (typeof node.props?.title === 'string') out.push(node.props.title);
        collectStrings(node.props?.children, out);
      }
      return out;
    }

    // 1. Settings page in English (including error, hostOutdated, customized workspace/schedule/reasoning)
    const React = createFakeReact();
    const ModelPicker = createModelPickerComponent(React);
    const state = {
      status: 'ready',
      savingKey: null,
      error: 'network down',
      errorSource: 'save',
      clientVersion: '0.9.0',
      hostVersion: '0.8.1',
      hostOutdated: true,
      revealRequest: null,
      workspaces: [
        { id: 'ws-1', title: 'alpha', path: '/repos/alpha' },
        { id: 'ws-2', title: 'beta', path: '/repos/beta' },
      ],
      schedules: [
        { id: 'sched-1', title: 'Daily Job', cwd: '/repos/alpha', status: 'active' },
        { id: 'sched-2', title: 'Paused Job', cwd: '/repos/beta', status: 'paused' },
      ],
      catalog: {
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
                  defaultEffort: 'high',
                },
              },
            ],
          },
        ],
      },
      hostDefault: { provider: 'antigravity', model: 'gemini-4-neon' },
      adapterDefaultEfforts: { 'antigravity/gemini-4-neon': 'high' },
      config: {
        version: 1,
        globalDefault: {
          enabled: true,
          selection: { provider: 'antigravity', model: 'gemini-4-neon', reasoningEffort: 'low' },
        },
        scheduleDefault: { selection: null },
        workspaces: {
          'ws-1': { path: '/repos/alpha', title: 'alpha', selection: { provider: 'gone', model: 'old' } },
        },
        schedules: {
          'sched-1': {
            title: 'Daily Job',
            selection: { provider: 'antigravity', model: 'gemini-4-neon', reasoningEffort: 'deleted-tier' },
          },
        },
        modelReasoningDefaults: { 'antigravity/gemini-4-neon': 'low' },
      },
    };
    const store = {
      subscribe: () => () => {},
      getSnapshot: () => state,
      load: async () => {},
      setGlobalDefault: async () => {},
      setScheduleDefault: async () => {},
      setWorkspaceDefault: async () => {},
      setScheduleTaskDefault: async () => {},
      setModelReasoningDefault: async () => {},
      clearReveal: () => {},
    };

    const Page = createSettingsPanelComponent(React, store, ModelPicker);
    // Recursively expand function components so ModelPicker's strings are checked too.
    function expandTree(node) {
      if (Array.isArray(node)) return node.map(expandTree);
      if (node && typeof node === 'object') {
        if (typeof node.type === 'function') return expandTree(node.type(node.props));
        return { ...node, props: { ...node.props, children: expandTree(node.props?.children) } };
      }
      return node;
    }
    const settingsTree = expandTree(React.__render(Page));
    const settingsText = collectStrings(settingsTree).join('\n');
    assert.ok(!/[\u4e00-\u9fff]/.test(settingsText), `English settings page should have no Chinese:\n${settingsText}`);
    for (const expected of [
      'Default models',
      'General',
      'Global default model',
      'Schedule default model',
      'Workspace default models',
      '1 of 2 workspaces customized',
      'Per-task schedule models',
      '1 of 2 scheduled tasks customized',
      'Active',
      'Per-model default reasoning effort',
      '1 of 1 model customized',
      'Follow provider default: High',
      'Default reasoning effort',
      'old (gone · unavailable)',
      'deleted-tier (unavailable)',
      'Reset',
      'Show all',
      'Failed to save: network down',
      'Plugin updated to v0.9.0',
      'Model priority: Per-task schedule > Schedule default > Workspace default > Global default',
      'Reasoning effort priority: Manual pick > Model default > Provider default',
    ]) {
      assert.ok(settingsText.includes(expected), `English settings page should include "${expected}"`);
    }
    React.__runEffectCleanup();

    // 2. Workspace menu in English (including failure notices)
    const menu = openWorkspaceMenuRow({ selection: null, failSave: true, locale: 'en-US' });
    try {
      const entry = menu.row('Default model · Follow global');
      assert.ok(entry, 'workspace menu entry should render in English');
      entry.focus();
      entry.click();
      assert.deepEqual(menu.labelsOf(menu.levels()[0]), [
        'Follow global default',
        'Gemini Neon (Antigravity)',
        'Plain Chat',
        'GLM-5.4',
        'Gemini Neon (Magpie)',
        'Open in Settings…',
      ]);
      menu.events.failOpen = true;
      menu.row('Open in Settings…', menu.levels()[0]).click();
      assert.equal(
        menu.notices[0],
        'Could not open Settings. Open Settings → Default models from the sidebar.',
      );
      entry.focus();
      entry.click();
      menu.row('Plain Chat', menu.levels()[0]).click();
      await new Promise((resolve) => setImmediate(resolve));
      assert.equal(menu.notices[1], 'Failed to set workspace default model');
    } finally {
      menu.restore();
    }

    // 3. Schedule portal in English (page header + existing editor + new-task editor)
    attachLocale(createMockLocaleService('en'));
    const PortalReact = createFakeReact();
    const PortalModelPicker = createModelPickerComponent(PortalReact);
    const ReactDOM = { createPortal: (children, container, key) => ({ children, container, key }) };
    const page = new FakeEl('section', { attrs: { 'data-testid': 'task-manager-page' } });
    const heading = new FakeEl('div', { className: 'CDG4uW_pageHeading' });
    const existingEditor = new FakeEl('fieldset', {
      className: 'CDG4uW_taskEditor',
      fiberProps: { task: { id: 'sched-1', title: 'Daily Job' }, hostActions: {}, onDelete() {} },
    });
    const newEditor = new FakeEl('fieldset', {
      className: 'CDG4uW_taskEditor',
      fiberProps: { task: null, hostActions: {}, onDelete() {} },
    });
    page.appendChild(heading);
    page.appendChild(existingEditor);
    page.appendChild(newEditor);
    const body = new FakeEl('body');
    body.appendChild(page);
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
    globalThis.requestAnimationFrame = (fn) => fn();
    try {
      const SchedulePortalHost = createSchedulePortalComponent(PortalReact, ReactDOM, store, PortalModelPicker);
      PortalReact.__render(SchedulePortalHost);
      const portalsTree = PortalReact.__render(SchedulePortalHost);
      const portalText = portalsTree.props.children.map((p) => collectStrings(expandTree(p.children)).join('\n')).join('\n');
      assert.ok(!/[\u4e00-\u9fff]/.test(portalText), `English schedule portal should have no Chinese:\n${portalText}`);
      assert.ok(portalText.includes('Schedule default model'));
      assert.ok(portalText.includes('Run model'));
      assert.ok(portalText.includes("Saved immediately — no need to click the task's Save button."));
      assert.ok(portalText.includes('Applied automatically once the task is created.'));
      PortalReact.__runEffectCleanup();
    } finally {
      globalThis.document = prevDoc;
      globalThis.window = prevWindow;
      globalThis.requestAnimationFrame = prevRAF;
      delete globalThis.MutationObserver;
    }
  } finally {
    attachLocale(null);
  }
});
