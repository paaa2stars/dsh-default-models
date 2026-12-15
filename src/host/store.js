/**
 * Durable atomic JSON config store for dsh-default-models.
 * Resolves path dynamically via DSH home directory (never hardcodes machine paths).
 */

import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { homedir } from 'node:os';
import { randomBytes } from 'node:crypto';
import { createEmptyConfig, normalizeConfig } from '../shared/schema.js';

/**
 * Resolve the persistent storage file path without any hardcoded user paths.
 * @param {any} [ctx]
 * @returns {string}
 */
export function resolveStoragePath(ctx) {
  try {
    const homeFn = ctx?.get?.('dshHomePath');
    if (typeof homeFn === 'function') {
      return homeFn('storages', 'default-models.json');
    }
  } catch {
    // Fall back to env/homedir below.
  }
  const dshHome = process.env.DSH_HOME || join(homedir(), '.dsh');
  return join(dshHome, 'storages', 'default-models.json');
}

export class DefaultModelsStore {
  /** @param {string} filePath */
  constructor(filePath) {
    this.filePath = filePath;
    this.state = createEmptyConfig();
    this.writeChain = Promise.resolve();
    this.listeners = new Set();
    this.loadSync();
  }

  loadSync() {
    if (!existsSync(this.filePath)) {
      this.state = createEmptyConfig();
      return this.state;
    }
    try {
      const raw = readFileSync(this.filePath, 'utf8');
      this.state = normalizeConfig(JSON.parse(raw));
    } catch {
      this.state = createEmptyConfig();
    }
    return this.state;
  }

  async reload() {
    try {
      const raw = await readFile(this.filePath, 'utf8');
      this.state = normalizeConfig(JSON.parse(raw));
    } catch (err) {
      if (err && err.code === 'ENOENT') {
        this.state = createEmptyConfig();
      } else {
        throw err;
      }
    }
    this.notify();
    return this.getSnapshot();
  }

  getSnapshot() {
    return structuredClone(this.state);
  }

  /** @param {(state: any) => void} fn */
  subscribe(fn) {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  notify() {
    const snap = this.getSnapshot();
    for (const fn of this.listeners) {
      try {
        fn(snap);
      } catch {
        // Isolate subscriber errors.
      }
    }
  }

  /**
   * Mutate config atomically inside a serialized queue.
   * @param {(draft: ReturnType<typeof createEmptyConfig>) => ReturnType<typeof createEmptyConfig> | void} updater
   */
  async update(updater) {
    const op = this.writeChain.then(async () => {
      const draft = this.getSnapshot();
      const maybeNext = updater(draft);
      const next = normalizeConfig(maybeNext === undefined ? draft : maybeNext);
      await this.persistAtomic(next);
      this.state = next;
      this.notify();
      return this.getSnapshot();
    });
    this.writeChain = op.catch(() => {});
    return op;
  }

  /** @param {any} data */
  async persistAtomic(data) {
    const dir = dirname(this.filePath);
    await mkdir(dir, { recursive: true });
    const tmpPath = `${this.filePath}.tmp.${process.pid}.${randomBytes(4).toString('hex')}`;
    const payload = `${JSON.stringify(data, null, 2)}\n`;
    try {
      await writeFile(tmpPath, payload, { encoding: 'utf8', mode: 0o600 });
      await rename(tmpPath, this.filePath);
    } catch (err) {
      try {
        await unlink(tmpPath);
      } catch {
        // Ignore cleanup error.
      }
      throw err;
    }
  }
}
