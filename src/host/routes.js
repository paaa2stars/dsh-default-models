/**
 * Authenticated HTTP routes mounted on `ctx.webServer` under `/dsh-default-models/api`.
 *
 * Security: `ctx.webServer.register(...)` enforces DSH's default `auth: 'required'` policy,
 * so unauthenticated browser pages cannot read or mutate default model rules.
 */

import { makeModelKey, normalizePathKey, normalizeSelection } from '../shared/schema.js';
import { resolveCandidates } from '../shared/resolver.js';

export const API_PREFIX = '/dsh-default-models/api';
const MAX_BODY_BYTES = 256 * 1024;

/**
 * Read and parse a bounded JSON request body.
 * @param {import('node:http').IncomingMessage} req
 */
async function readJsonBody(req) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > MAX_BODY_BYTES) {
      const err = new Error('Request body too large');
      err.status = 413;
      throw err;
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    const err = new Error('Invalid JSON payload');
    err.status = 400;
    throw err;
  }
}

/**
 * Send a JSON response with `Cache-Control: no-store`.
 * @param {import('node:http').ServerResponse} res
 * @param {number} status
 * @param {unknown} data
 */
function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

/**
 * Create the HTTP request handler for `/dsh-default-models/api/*`.
 * Exported separately so unit tests can invoke it directly without spinning up Cordis.
 *
 * @param {import('./controller.js').DefaultModelsController} controller
 * @param {import('./store.js').DefaultModelsStore} store
 */
export function createApiHandler(controller, store) {
  return async function handleApiRequest(req, res) {
    try {
      const method = (req.method || 'GET').toUpperCase();
      const parsed = new URL(req.url || '/', 'http://localhost');
      const subpath = parsed.pathname.startsWith(API_PREFIX)
        ? parsed.pathname.slice(API_PREFIX.length) || '/'
        : parsed.pathname;

      // GET /state — full config + host default + workspaces + schedules + model catalog
      if (method === 'GET' && (subpath === '/state' || subpath === '/')) {
        const payload = await controller.buildStatePayload();
        return sendJson(res, 200, { ok: true, ...payload });
      }

      // POST /global — update pinned global default { enabled?: boolean, selection?: Selection | null }
      if (method === 'POST' && subpath === '/global') {
        const body = await readJsonBody(req);
        const selection = body.selection === null ? null : normalizeSelection(body.selection);
        if (body.selection !== undefined && body.selection !== null && !selection) {
          return sendJson(res, 400, { ok: false, error: 'Invalid model selection' });
        }

        const nextConfig = await store.update((draft) => {
          const nextSel = body.selection === undefined ? draft.globalDefault.selection : selection;
          const nextEnabled =
            body.enabled === undefined ? draft.globalDefault.enabled : Boolean(body.enabled);
          draft.globalDefault = {
            enabled: nextEnabled && nextSel !== null,
            selection: nextSel,
          };
        });

        if (nextConfig.globalDefault.enabled && nextConfig.globalDefault.selection) {
          await controller.syncPinnedGlobalToHost(nextConfig.globalDefault.selection);
        }
        await controller.refreshBlankLiveSessions();
        return sendJson(res, 200, {
          ok: true,
          config: nextConfig,
          hostDefault: controller.getHostDefaultModel(),
        });
      }

      // POST /schedule-default — update global schedule default { selection: Selection | null }
      if (method === 'POST' && subpath === '/schedule-default') {
        const body = await readJsonBody(req);
        const selection = body.selection === null ? null : normalizeSelection(body.selection);
        if (body.selection !== null && !selection) {
          return sendJson(res, 400, { ok: false, error: 'Invalid model selection' });
        }

        const nextConfig = await store.update((draft) => {
          draft.scheduleDefault = { selection };
        });
        return sendJson(res, 200, { ok: true, config: nextConfig });
      }

      // POST /workspace — set or clear one workspace default
      // { workspaceId: string, path?: string, title?: string, selection: Selection | null }
      if (method === 'POST' && subpath === '/workspace') {
        const body = await readJsonBody(req);
        const workspaceId = typeof body.workspaceId === 'string' ? body.workspaceId.trim() : '';
        if (!workspaceId) {
          return sendJson(res, 400, { ok: false, error: 'workspaceId is required' });
        }
        const selection = body.selection === null ? null : normalizeSelection(body.selection);
        if (body.selection !== null && !selection) {
          return sendJson(res, 400, { ok: false, error: 'Invalid model selection' });
        }

        // Fill path/title from workspaceRegistry if caller only passed workspaceId.
        const registered = controller.listWorkspaces().find((w) => w.id === workspaceId);
        const wsPath = normalizePathKey(body.path || registered?.path || '');
        const wsTitle = (typeof body.title === 'string' && body.title.trim()) || registered?.title || undefined;

        const nextConfig = await store.update((draft) => {
          if (!selection) {
            delete draft.workspaces[workspaceId];
          } else {
            draft.workspaces[workspaceId] = {
              ...(wsPath ? { path: wsPath } : {}),
              ...(wsTitle ? { title: wsTitle } : {}),
              selection,
            };
          }
        });

        await controller.refreshBlankLiveSessions(workspaceId);
        return sendJson(res, 200, { ok: true, config: nextConfig });
      }

      // POST /schedule — set or clear one scheduled task override
      // { taskId: string, title?: string, selection: Selection | null }
      if (method === 'POST' && subpath === '/schedule') {
        const body = await readJsonBody(req);
        const taskId = typeof body.taskId === 'string' ? body.taskId.trim() : '';
        if (!taskId) {
          return sendJson(res, 400, { ok: false, error: 'taskId is required' });
        }
        const selection = body.selection === null ? null : normalizeSelection(body.selection);
        if (body.selection !== null && !selection) {
          return sendJson(res, 400, { ok: false, error: 'Invalid model selection' });
        }

        const schedules = await controller.listSchedules();
        const found = schedules.find((s) => s.id === taskId);
        const title = (typeof body.title === 'string' && body.title.trim()) || found?.title || undefined;

        const nextConfig = await store.update((draft) => {
          if (!selection) {
            delete draft.schedules[taskId];
          } else {
            draft.schedules[taskId] = {
              ...(title ? { title } : {}),
              selection,
            };
          }
        });
        return sendJson(res, 200, { ok: true, config: nextConfig });
      }

      // POST /model-reasoning — set or clear per-model default reasoning effort
      // { provider: string, model: string, effort: string | null }
      if (method === 'POST' && subpath === '/model-reasoning') {
        const body = await readJsonBody(req);
        const key = makeModelKey(body.provider, body.model);
        if (!key) {
          return sendJson(res, 400, { ok: false, error: 'provider and model are required' });
        }
        const effort =
          body.effort === null || body.effort === undefined
            ? ''
            : typeof body.effort === 'string'
              ? body.effort.trim()
              : null;
        if (effort === null) {
          return sendJson(res, 400, { ok: false, error: 'Invalid reasoning effort' });
        }

        const nextConfig = await store.update((draft) => {
          if (!draft.modelReasoningDefaults || typeof draft.modelReasoningDefaults !== 'object') {
            draft.modelReasoningDefaults = {};
          }
          if (!effort || effort === '__unset__') {
            delete draft.modelReasoningDefaults[key];
          } else {
            draft.modelReasoningDefaults[key] = effort;
          }
        });

        controller.notifyCatalogUpdated();
        const catalog = await controller.getModelCatalog();
        return sendJson(res, 200, {
          ok: true,
          config: nextConfig,
          catalog,
          adapterDefaultEfforts: controller.getAdapterDefaultEfforts(),
        });
      }

      // POST /resolve — preview effective model resolution for a given context
      if (method === 'POST' && subpath === '/resolve') {
        const body = await readJsonBody(req);
        const cwd = typeof body.cwd === 'string' ? body.cwd : undefined;
        const workspaceContext = await controller.resolveWorkspaceContext(cwd);
        // An explicit workspaceId means "this workspace itself", as the host binds it.
        if (typeof body.workspaceId === 'string') {
          const bound = workspaceContext.registeredWorkspaces.find((w) => w.id === body.workspaceId);
          if (bound) workspaceContext.workspace = { id: bound.id, path: bound.path };
        }
        const candidates = resolveCandidates(store.getSnapshot(), {
          isSchedule: Boolean(body.isSchedule),
          taskId: typeof body.taskId === 'string' ? body.taskId : undefined,
          cwd,
          ...workspaceContext,
        });
        return sendJson(res, 200, {
          ok: true,
          primary: candidates[0] ?? null,
          candidates,
          hostDefault: controller.getHostDefaultModel(),
        });
      }

      return sendJson(res, 404, { ok: false, error: `Unknown endpoint: ${method} ${subpath}` });
    } catch (err) {
      const status = typeof err?.status === 'number' ? err.status : 500;
      return sendJson(res, status, {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  };
}

/**
 * Mount the HTTP API routes onto `ctx.webServer` with DSH's default auth protection.
 * @param {any} ctx
 * @param {import('./controller.js').DefaultModelsController} controller
 * @param {import('./store.js').DefaultModelsStore} store
 */
export function mountApiRoutes(ctx, controller, store) {
  ctx.inject(['webServer'], (webCtx) => {
    const handler = createApiHandler(controller, store);
    webCtx.effect(() =>
      webCtx.webServer.register({
        kind: 'prefix',
        path: API_PREFIX,
        auth: 'required',
        handler,
      }),
    );
  });
}
