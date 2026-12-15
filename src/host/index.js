/**
 * Cordis host plugin entrypoint for `dsh-default-models`.
 */

import { DefaultModelsStore, resolveStoragePath } from './store.js';
import { DefaultModelsController } from './controller.js';
import { mountApiRoutes } from './routes.js';

export const name = 'dsh-default-models';
export const inject = [];

/**
 * Cordis plugin `apply(ctx)` entrypoint.
 * @param {any} ctx
 */
export function apply(ctx) {
  const storagePath = resolveStoragePath(ctx);
  const store = new DefaultModelsStore(storagePath);
  const controller = new DefaultModelsController(ctx, store);

  controller.mount();
  mountApiRoutes(ctx, controller, store);

  ctx.logger?.info?.(`dsh-default-models: ready (storage: ${storagePath})`);
}

export default { name, inject, apply };
