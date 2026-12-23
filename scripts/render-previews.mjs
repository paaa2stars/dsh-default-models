#!/usr/bin/env node
/**
 * Automated, privacy-free UI preview generator for `dsh-default-models`.
 *
 * Renders the ACTUAL client components from `src/client/` inside headless Chrome
 * using 100% synthetic demo data (no local paths, workspaces, or real tasks),
 * so README previews stay in sync with future UI changes automatically.
 *
 * Usage:
 *   node scripts/render-previews.mjs
 *   CHROME_BIN=/path/to/chrome node scripts/render-previews.mjs
 *
 * Outputs (2x Retina PNGs):
 *   - assets/preview-settings-en.png
 *   - assets/preview-settings-zh.png
 *   - assets/preview-menu-en.png
 *   - assets/preview-menu-zh.png
 */

import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const ASSETS_DIR = join(ROOT, 'assets');

function findChrome() {
  if (process.env.CHROME_BIN && existsSync(process.env.CHROME_BIN)) {
    return process.env.CHROME_BIN;
  }
  const candidates = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ];
  for (const bin of candidates) {
    if (existsSync(bin)) return bin;
  }
  throw new Error('Chrome/Chromium not found. Set CHROME_BIN to your browser binary path.');
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
};

function renderHarnessHtml() {
  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <style>
    :root {
      --dsw-alias-bg-base: #f6f7f9;
      --dsw-alias-bg-layer-1: #ffffff;
      --dsw-alias-settings-card-fill: #ffffff;
      --dsw-alias-settings-card-stroke: rgba(15, 23, 42, 0.10);
      --dsw-alias-border-l1: rgba(15, 23, 42, 0.10);
      --dsw-alias-border-l2: rgba(15, 23, 42, 0.09);
      --dsw-alias-border-l3: rgba(15, 23, 42, 0.12);
      --dsw-alias-label-primary: #111827;
      --dsw-alias-label-secondary: #6b7280;
      --dsw-alias-label-tertiary: #9ca3af;
      --dsw-alias-interactive-bg-hover: rgba(15, 23, 42, 0.055);
      --dsw-alias-interactive-bg-hover-solid: rgba(15, 23, 42, 0.10);
      --dsw-alias-button-primary-fill: #2563eb;
      --dsw-alias-button-primary-hover: #1d4ed8;
      --dsw-alias-label-primary-foreground: #ffffff;
      --dsw-alias-state-error-primary: #dc2626;
      --dsw-alias-state-warning-primary: #b45309;
      --dsw-focus-ring-color: #3b82f6;
      --dsw-radius-md: 10px;
      --dsw-radius-xl: 16px;
      --dsw-elevation-prominent: 0 12px 32px rgba(15, 23, 42, 0.14), 0 0 0 0.5px rgba(15, 23, 42, 0.09);
      --ds-font-family-code: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    }

    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      background: #eef1f6;
      color: var(--dsw-alias-label-primary);
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Helvetica Neue", "Segoe UI", sans-serif;
      font-size: 14px;
      -webkit-font-smoothing: antialiased;
    }

    .stage {
      padding: 20px;
      min-height: 100vh;
      display: flex;
      align-items: flex-start;
      justify-content: center;
    }

    /* Settings window frame */
    .settings-shell {
      width: 1120px;
      background: var(--dsw-alias-bg-base);
      border-radius: 16px;
      border: 1px solid rgba(15, 23, 42, 0.10);
      box-shadow: 0 20px 50px rgba(15, 23, 42, 0.12);
      overflow: hidden;
      display: grid;
      grid-template-columns: 204px 1fr;
    }

    .settings-nav {
      background: #f1f3f7;
      border-right: 0.5px solid rgba(15, 23, 42, 0.08);
      padding: 16px 12px;
      display: flex;
      flex-direction: column;
      gap: 4px;
    }

    .traffic-lights {
      display: flex;
      gap: 7px;
      padding: 2px 6px 16px;
    }
    .dot {
      width: 11px;
      height: 11px;
      border-radius: 999px;
      background: #d1d5db;
    }
    .dot.red { background: #ff5f57; }
    .dot.yellow { background: #febc2e; }
    .dot.green { background: #28c840; }

    .nav-item {
      display: flex;
      align-items: center;
      gap: 9px;
      height: 34px;
      padding: 0 10px;
      border-radius: 9px;
      font-size: 13px;
      color: #4b5563;
      border: none;
      background: transparent;
      text-align: left;
      width: 100%;
    }
    .nav-item.active {
      background: #ffffff;
      color: #111827;
      font-weight: 500;
      box-shadow: 0 1px 2px rgba(15, 23, 42, 0.06);
    }

    .settings-main {
      padding: 22px 30px 26px;
      min-width: 0;
    }

    /* Workspace menu showcase frame */
    .menu-shell {
      width: 910px;
      height: 450px;
      background: var(--dsw-alias-bg-base);
      border-radius: 16px;
      border: 1px solid rgba(15, 23, 42, 0.10);
      box-shadow: 0 20px 50px rgba(15, 23, 42, 0.12);
      overflow: hidden;
      display: grid;
      grid-template-columns: 230px 1fr;
      position: relative;
    }

    .sidebar {
      background: #f1f3f7;
      border-right: 0.5px solid rgba(15, 23, 42, 0.08);
      padding: 16px 12px;
      display: flex;
      flex-direction: column;
      gap: 6px;
    }

    .sidebar-section {
      font-size: 11px;
      font-weight: 600;
      letter-spacing: 0.03em;
      text-transform: uppercase;
      color: #6b7280;
      padding: 4px 10px 4px;
    }

    .ws-item {
      display: flex;
      align-items: center;
      justify-content: space-between;
      height: 34px;
      padding: 0 10px;
      border-radius: 9px;
      font-size: 13px;
      color: #374151;
    }
    .ws-item.active {
      background: rgba(15, 23, 42, 0.07);
      color: #111827;
      font-weight: 500;
    }
    .ws-dots {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 22px;
      height: 22px;
      border-radius: 6px;
      background: rgba(15, 23, 42, 0.08);
      color: #111827;
      font-weight: 700;
      letter-spacing: 1px;
      font-size: 12px;
    }

    .canvas-bg {
      background: #ffffff;
      position: relative;
    }

    /* Native-like DSH MenuSurface + MenuItemButton styling */
    .preview-menu-surface,
    .dsh-dm-casc-panel {
      background: #ffffff;
      border-radius: 12px;
      border: 0.5px solid rgba(15, 23, 42, 0.10);
      box-shadow: var(--dsw-elevation-prominent);
      padding: 4px;
      min-width: 200px;
    }

    .host-menu {
      position: fixed;
      top: 72px;
      left: 158px;
      width: 302px;
      z-index: 1100;
    }

    .preview-menu-sep {
      height: 0.5px;
      background: rgba(15, 23, 42, 0.09);
      margin: 4px 8px;
    }

    .preview-menu-btn {
      appearance: none;
      border: none;
      background: transparent;
      width: 100%;
      height: 34px;
      padding: 0 10px;
      border-radius: 8px;
      display: flex;
      align-items: center;
      gap: 8px;
      color: #111827;
      font: inherit;
      font-size: 13px;
      text-align: left;
      cursor: pointer;
      white-space: nowrap;
      outline: none;
    }
    .preview-menu-btn:hover,
    .preview-menu-btn[aria-expanded="true"],
    .preview-menu-btn[data-preview-hover="true"] {
      background: rgba(15, 23, 42, 0.065);
    }
    .preview-menu-btn.danger {
      color: #dc2626;
    }
    .preview-menu-icon {
      width: 14px;
      height: 14px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex: none;
      color: #4b5563;
    }
    .preview-menu-label {
      flex: 1;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .preview-menu-trail {
      flex: none;
      display: inline-flex;
      align-items: center;
      color: #6b7280;
      margin-left: 6px;
    }
  </style>
</head>
<body>
  <div id="root"></div>
  <script type="module">
    import { ensureStyles } from '/src/client/styles.js';
    import { attachLocale, t } from '/src/client/i18n.js';
    import { createModelPickerComponent } from '/src/client/model-picker.js';
    import { createSettingsPanelComponent } from '/src/client/settings-panel.js';
    import { createWorkspaceMenuEntry } from '/src/client/workspace-menu.js';

    // Minimal zero-dependency React-compatible DOM renderer supporting the hooks used by src/client/*.
    function createMiniReact() {
      const Fragment = Symbol('Fragment');
      const SVG_NS = 'http://www.w3.org/2000/svg';
      const SVG_TAGS = new Set(['svg', 'circle', 'path', 'rect', 'line', 'polyline', 'polygon', 'g']);

      const instances = new Map();
      const pendingLayout = [];
      const pendingPassive = [];
      let active = null;
      let nextId = 0;
      let rootContainer = null;
      let rootVNode = null;
      let scheduled = false;

      const depsChanged = (a, b) => !a || !b || a.length !== b.length || a.some((v, i) => !Object.is(v, b[i]));
      const nextSlot = () => {
        active.slots[active.cursor] ??= {};
        return active.slots[active.cursor++];
      };

      const scheduleRender = () => {
        if (scheduled) return;
        scheduled = true;
        queueMicrotask(() => {
          scheduled = false;
          renderRoot();
        });
      };

      const React = {
        Fragment,
        createElement(type, props, ...children) {
          return { type, props: { ...(props || {}), children } };
        },
        useState(init) {
          const s = nextSlot();
          if (!('value' in s)) s.value = typeof init === 'function' ? init() : init;
          return [
            s.value,
            (next) => {
              const val = typeof next === 'function' ? next(s.value) : next;
              if (!Object.is(val, s.value)) {
                s.value = val;
                scheduleRender();
              }
            },
          ];
        },
        useRef(init) {
          const s = nextSlot();
          if (!('current' in s)) s.current = init;
          return s;
        },
        useCallback(fn) { return fn; },
        useMemo(fn, deps) {
          const s = nextSlot();
          if (depsChanged(s.deps, deps)) {
            s.deps = deps;
            s.value = fn();
          }
          return s.value;
        },
        useId() {
          const s = nextSlot();
          s.id ??= 'id' + (++nextId);
          return s.id;
        },
        useLayoutEffect(fn, deps) {
          const s = nextSlot();
          if (depsChanged(s.deps, deps)) {
            s.deps = deps;
            pendingLayout.push({ slot: s, fn });
          }
        },
        useEffect(fn, deps) {
          const s = nextSlot();
          if (depsChanged(s.deps, deps)) {
            s.deps = deps;
            pendingPassive.push({ slot: s, fn });
          }
        },
        useSyncExternalStore(subscribe, getSnapshot) {
          const s = nextSlot();
          if (!s.subscribed) {
            s.subscribed = true;
            subscribe(() => scheduleRender());
          }
          return getSnapshot();
        },
      };

      function buildDom(node, path, inSvg = false) {
        if (node === null || node === undefined || typeof node === 'boolean') return [];
        if (Array.isArray(node)) {
          const out = [];
          node.forEach((child, i) => out.push(...buildDom(child, path + '.' + i, inSvg)));
          return out;
        }
        if (typeof node !== 'object') {
          return [document.createTextNode(String(node))];
        }
        const { type, props } = node;
        if (type === Fragment) {
          return buildDom(props.children, path + 'f', inSvg);
        }
        if (typeof type === 'function') {
          let inst = instances.get(path);
          if (!inst) {
            inst = { slots: [] };
            instances.set(path, inst);
          }
          const prev = active;
          active = inst;
          inst.cursor = 0;
          const rendered = type(props);
          active = prev;
          return buildDom(rendered, path + '>', inSvg);
        }

        const isSvg = inSvg || SVG_TAGS.has(type);
        const el = isSvg ? document.createElementNS(SVG_NS, type) : document.createElement(type);
        let deferredValue;

        for (const [k, v] of Object.entries(props || {})) {
          if (k === 'children' || k === 'key' || v === undefined || v === null) continue;
          if (k === 'ref') {
            if (typeof v === 'function') v(el);
            else if (v && typeof v === 'object') v.current = el;
          } else if (k === 'className') {
            if (isSvg) el.setAttribute('class', v);
            else el.className = v;
          } else if (k === 'style' && typeof v === 'object') {
            for (const [sk, sv] of Object.entries(v)) {
              if (sv === undefined || sv === null) continue;
              if (sk.startsWith('--')) el.style.setProperty(sk, String(sv));
              else el.style[sk] = sv;
            }
          } else if (/^on[A-Z]/.test(k) && typeof v === 'function') {
            el.addEventListener(k.slice(2).toLowerCase(), v);
          } else if (k === 'value' && type === 'select') {
            deferredValue = v;
          } else if (k === 'disabled') {
            if (v) el.disabled = true;
          } else if (k.startsWith('aria-')) {
            el.setAttribute(k, String(v));
          } else if (typeof v === 'boolean') {
            if (v) el.setAttribute(k, '');
          } else {
            el.setAttribute(k, String(v));
          }
        }

        for (const child of buildDom(props.children, path + '/', isSvg)) {
          el.appendChild(child);
        }
        if (deferredValue !== undefined) {
          el.value = deferredValue;
        }
        return [el];
      }

      function renderRoot() {
        pendingLayout.length = 0;
        pendingPassive.length = 0;
        const nodes = buildDom(rootVNode, 'r', false);
        rootContainer.replaceChildren(...nodes);
        for (const item of [...pendingLayout].reverse()) {
          item.slot.cleanup?.();
          item.slot.cleanup = item.fn();
        }
        for (const item of [...pendingPassive].reverse()) {
          item.slot.cleanup?.();
          item.slot.cleanup = item.fn();
        }
      }

      return {
        React,
        mount(container, vnode) {
          rootContainer = container;
          rootVNode = vnode;
          renderRoot();
        },
        rerender: renderRoot,
      };
    }

    const params = new URLSearchParams(location.search);
    const view = params.get('view') || 'settings';
    const lang = params.get('lang') || 'en';
    const isZh = lang.startsWith('zh');

    ensureStyles();
    attachLocale({ getSnapshot: () => ({ active: lang }), subscribe: () => () => {} });

    // 100% synthetic demo catalog, workspaces, and scheduled tasks (zero private data).
    const demoState = {
      status: 'ready',
      saving: false,
      savingKey: null,
      error: null,
      errorSource: null,
      clientVersion: '0.9.0',
      hostVersion: '0.9.0',
      hostOutdated: false,
      revealRequest: null,
      hostDefault: { provider: 'anthropic', model: 'claude-sonnet-4' },
      catalog: {
        groups: [
          {
            id: 'deepseek',
            name: 'DeepSeek',
            models: [
              {
                id: 'deepseek-r1',
                name: 'DeepSeek-R1',
                reasoning: {
                  efforts: isZh
                    ? [{ id: 'low', name: '低' }, { id: 'medium', name: '中' }, { id: 'high', name: '高' }]
                    : [{ id: 'low', name: 'Low' }, { id: 'medium', name: 'Medium' }, { id: 'high', name: 'High' }],
                  defaultEffort: 'medium',
                },
              },
              { id: 'deepseek-v3', name: 'DeepSeek-V3' },
            ],
          },
          {
            id: 'anthropic',
            name: 'Anthropic',
            models: [
              {
                id: 'claude-sonnet-4',
                name: 'Claude Sonnet 4',
                reasoning: {
                  efforts: isZh
                    ? [{ id: 'low', name: '低' }, { id: 'medium', name: '中' }, { id: 'high', name: '高' }]
                    : [{ id: 'low', name: 'Low' }, { id: 'medium', name: 'Medium' }, { id: 'high', name: 'High' }],
                  defaultEffort: 'medium',
                },
              },
            ],
          },
          {
            id: 'openai',
            name: 'OpenAI',
            models: [
              {
                id: 'gpt-5',
                name: 'GPT-5',
                reasoning: {
                  efforts: isZh
                    ? [{ id: 'low', name: '低' }, { id: 'medium', name: '中' }, { id: 'high', name: '高' }]
                    : [{ id: 'low', name: 'Low' }, { id: 'medium', name: 'Medium' }, { id: 'high', name: 'High' }],
                  defaultEffort: 'medium',
                },
              },
            ],
          },
        ],
        failures: [],
        defaultSelection: { provider: 'anthropic', model: 'claude-sonnet-4' },
      },
      workspaces: [
        { id: 'ws-web', title: 'acme-web', path: '/workspace/acme-web' },
        { id: 'ws-docs', title: 'docs-site', path: '/workspace/docs-site' },
        { id: 'ws-mobile', title: 'mobile-app', path: '/workspace/mobile-app' },
      ],
      schedules: [
        {
          id: 'sched-digest',
          title: isZh ? '每日代码摘要' : 'Daily Code Digest',
          cwd: '/workspace/acme-web',
          status: 'active',
        },
        {
          id: 'sched-notes',
          title: isZh ? '每周发布说明' : 'Weekly Release Notes',
          cwd: '/workspace/docs-site',
          status: 'paused',
        },
      ],
      adapterDefaultEfforts: {
        'deepseek/deepseek-r1': 'medium',
        'anthropic/claude-sonnet-4': 'medium',
        'openai/gpt-5': 'medium',
      },
      config: {
        version: 1,
        globalDefault: {
          enabled: true,
          selection: { provider: 'anthropic', model: 'claude-sonnet-4' },
        },
        scheduleDefault: {
          selection: { provider: 'deepseek', model: 'deepseek-v3' },
        },
        workspaces: {
          'ws-web': {
            path: '/workspace/acme-web',
            title: 'acme-web',
            selection: { provider: 'deepseek', model: 'deepseek-r1', reasoningEffort: 'high' },
          },
        },
        schedules: {
          'sched-digest': {
            title: isZh ? '每日代码摘要' : 'Daily Code Digest',
            selection: { provider: 'openai', model: 'gpt-5', reasoningEffort: 'medium' },
          },
        },
        modelReasoningDefaults: {
          'deepseek/deepseek-r1': 'high',
        },
      },
    };

    const store = {
      subscribe: () => () => {},
      getSnapshot: () => demoState,
      load: async () => demoState,
      setGlobalDefault: async () => {},
      setScheduleDefault: async () => {},
      setWorkspaceDefault: async () => {},
      setScheduleTaskDefault: async () => {},
      setModelReasoningDefault: async () => {},
      requestReveal: () => {},
      clearReveal: () => {},
    };

    const { React, mount } = createMiniReact();
    const h = React.createElement;
    const ModelPicker = createModelPickerComponent(React);

    const iconCircle = h(
      'svg',
      { width: 15, height: 15, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.4 },
      h('circle', { cx: 8, cy: 8, r: 5.5 }),
      h('circle', { cx: 8, cy: 8, r: 2 }),
    );
    const iconSliders = h(
      'svg',
      { width: 15, height: 15, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round' },
      h('line', { x1: 2.5, y1: 4.5, x2: 13.5, y2: 4.5 }),
      h('line', { x1: 2.5, y1: 11.5, x2: 13.5, y2: 11.5 }),
      h('circle', { cx: 6, cy: 4.5, r: 1.6, fill: '#f1f3f7' }),
      h('circle', { cx: 10.5, cy: 11.5, r: 1.6, fill: '#f1f3f7' }),
    );
    const iconCube = h(
      'svg',
      { width: 15, height: 15, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.4, strokeLinejoin: 'round' },
      h('path', { d: 'M8 2.2L13 5v6l-5 2.8L3 11V5l5-2.8z' }),
      h('path', { d: 'M8 8v5.8M8 8l5-3M8 8L3 5' }),
    );
    const iconPlug = h(
      'svg',
      { width: 15, height: 15, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round' },
      h('path', { d: 'M6 2.5v3M10 2.5v3M4.5 5.5h7v2.2a3.5 3.5 0 01-7 0V5.5zM8 11.2v2.3' }),
    );

    if (view === 'settings') {
      const SettingsPanel = createSettingsPanelComponent(React, store, ModelPicker);
      const navItems = [
        { label: isZh ? '通用' : 'General', icon: iconSliders },
        { label: isZh ? '模型' : 'Models', icon: iconCube },
        { label: t('sectionTitle'), icon: iconCircle, active: true },
        { label: isZh ? '插件' : 'Plugins', icon: iconPlug },
      ];
      mount(
        document.getElementById('root'),
        h(
          'div',
          { className: 'stage' },
          h(
            'div',
            { className: 'settings-shell' },
            h(
              'nav',
              { className: 'settings-nav' },
              h(
                'div',
                { className: 'traffic-lights' },
                h('span', { className: 'dot red' }),
                h('span', { className: 'dot yellow' }),
                h('span', { className: 'dot green' }),
              ),
              navItems.map((item) =>
                h(
                  'button',
                  { key: item.label, type: 'button', className: 'nav-item' + (item.active ? ' active' : '') },
                  item.icon,
                  h('span', null, item.label),
                ),
              ),
            ),
            h('main', { className: 'settings-main' }, h(SettingsPanel)),
          ),
        ),
      );
    } else {
      const chevronRight = h(
        'svg',
        { width: 12, height: 12, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round' },
        h('path', { d: 'M6 4l4 4-4 4' }),
      );
      const trailCheck = h(
        'svg',
        { width: 13, height: 13, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round' },
        h('path', { d: 'M3 8.5l3.2 3.2L13 4.5' }),
      );

      const Primitives = {
        MenuSurface({ children, className, ...rest }) {
          return h('div', { ...rest, className: 'preview-menu-surface ' + (className || '') }, children);
        },
        MenuItemButton({ onSelect, icon, selected, separatorBefore, wrapperProps, children, ...button }) {
          return h(
            'div',
            wrapperProps || {},
            separatorBefore ? h('div', { className: 'preview-menu-sep', role: 'separator' }) : null,
            h(
              'button',
              { ...button, type: 'button', role: 'menuitem', className: 'preview-menu-btn', onClick: onSelect },
              icon ? h('span', { className: 'preview-menu-icon' }, icon) : null,
              h('span', { className: 'preview-menu-label' }, children),
              selected ? h('span', { className: 'preview-menu-trail' }, trailCheck) : null,
              button['aria-haspopup'] ? h('span', { className: 'preview-menu-trail' }, chevronRight) : null,
            ),
          );
        },
      };

      const WorkspaceDefaultModelRow = createWorkspaceMenuEntry(React, Primitives, store, {
        notify: () => {},
        openSettings: () => true,
      });

      const nativeIconPlus = h(
        'svg',
        { width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round' },
        h('path', { d: 'M8 3.5v9M3.5 8h9' }),
      );
      const nativeIconEdit = h(
        'svg',
        { width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round' },
        h('path', { d: 'M11.2 2.8l2 2-7.4 7.4-2.5.5.5-2.5 7.4-7.4z' }),
      );
      const nativeIconTrash = h(
        'svg',
        { width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round' },
        h('path', { d: 'M3.5 4.5h9M6 4.5V3h4v1.5M5 4.5l.6 8.5h4.8l.6-8.5' }),
      );

      mount(
        document.getElementById('root'),
        h(
          'div',
          { className: 'stage' },
          h(
            'div',
            { className: 'menu-shell' },
            h(
              'aside',
              { className: 'sidebar' },
              h(
                'div',
                { className: 'traffic-lights' },
                h('span', { className: 'dot red' }),
                h('span', { className: 'dot yellow' }),
                h('span', { className: 'dot green' }),
              ),
              h('div', { className: 'sidebar-section' }, isZh ? '工作区' : 'Workspaces'),
              h(
                'div',
                { className: 'ws-item active' },
                h('span', null, 'acme-web'),
                h('span', { className: 'ws-dots' }, '⋯'),
              ),
              h('div', { className: 'ws-item' }, h('span', null, 'docs-site')),
              h('div', { className: 'ws-item' }, h('span', null, 'mobile-app')),
            ),
            h('div', { className: 'canvas-bg' }),
            h(
              'div',
              { className: 'preview-menu-surface host-menu', role: 'menu' },
              h(
                'button',
                { type: 'button', className: 'preview-menu-btn' },
                h('span', { className: 'preview-menu-icon' }, nativeIconPlus),
                h('span', { className: 'preview-menu-label' }, isZh ? '新建会话' : 'New session'),
              ),
              h(
                'button',
                { type: 'button', className: 'preview-menu-btn' },
                h('span', { className: 'preview-menu-icon' }, nativeIconEdit),
                h('span', { className: 'preview-menu-label' }, isZh ? '重命名' : 'Rename'),
              ),
              h(
                'button',
                { type: 'button', className: 'preview-menu-btn danger' },
                h('span', { className: 'preview-menu-icon', style: { color: '#dc2626' } }, nativeIconTrash),
                h('span', { className: 'preview-menu-label' }, isZh ? '移除工作区' : 'Remove workspace'),
              ),
              h(WorkspaceDefaultModelRow, {
                target: { kind: 'workspace', value: { workspaceId: 'ws-web', displayTitle: 'acme-web' } },
                dismiss: () => {},
              }),
            ),
          ),
        ),
      );

      // Programmatically open Level 1 ("Default model") and Level 2 ("DeepSeek-R1") for the screenshot.
      setTimeout(() => {
        const entryBtn = document.querySelector('.host-menu button[aria-haspopup="menu"]');
        entryBtn?.click();
        setTimeout(() => {
          const level1 = document.querySelectorAll('.dsh-dm-casc-panel')[0];
          const modelBtn = Array.from(level1?.querySelectorAll('button') || []).find(
            (b) => b.textContent.trim() === 'DeepSeek-R1',
          );
          modelBtn?.click();
          setTimeout(() => {
            document.activeElement?.blur?.();
          }, 40);
        }, 80);
      }, 80);
    }
  </script>
</body>
</html>`;
}

async function main() {
  const chromeBin = findChrome();
  mkdirSync(ASSETS_DIR, { recursive: true });

  const server = createServer((req, res) => {
    const parsed = new URL(req.url || '/', 'http://127.0.0.1');
    if (parsed.pathname === '/preview.html') {
      const html = renderHarnessHtml();
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(html);
      return;
    }
    const rel = parsed.pathname.replace(/^\/+/, '');
    const full = resolve(ROOT, rel);
    if (!full.startsWith(resolve(ROOT, 'src')) || !existsSync(full)) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    res.writeHead(200, { 'content-type': MIME[extname(full)] || 'application/octet-stream' });
    res.end(readFileSync(full));
  });

  await new Promise((resolveReady) => server.listen(0, '127.0.0.1', resolveReady));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}/preview.html`;

  const targets = [
    { view: 'settings', lang: 'en', width: 1160, height: 1050, file: 'preview-settings-en.png' },
    { view: 'settings', lang: 'zh-CN', width: 1160, height: 1050, file: 'preview-settings-zh.png' },
    { view: 'menu', lang: 'en', width: 950, height: 490, file: 'preview-menu-en.png' },
    { view: 'menu', lang: 'zh-CN', width: 950, height: 490, file: 'preview-menu-zh.png' },
  ];

  const userDataDir = mkdtempSync(join(tmpdir(), 'dsh-dm-chrome-'));
  try {
    for (const target of targets) {
      const outPath = join(ASSETS_DIR, target.file);
      const url = `${baseUrl}?view=${target.view}&lang=${target.lang}`;
      await execFileAsync(
        chromeBin,
        [
          '--headless',
          `--user-data-dir=${userDataDir}`,
          '--no-first-run',
          '--no-default-browser-check',
          '--use-mock-keychain',
          '--password-store=basic',
          '--disable-gpu',
          '--disable-extensions',
          '--no-sandbox',
          '--hide-scrollbars',
          '--force-device-scale-factor=2',
          `--window-size=${target.width},${target.height}`,
          '--virtual-time-budget=1500',
          `--screenshot=${outPath}`,
          url,
        ],
        { timeout: 20000 },
      );
      console.log(`[previews] generated assets/${target.file}`);
    }
  } finally {
    server.close();
    rmSync(userDataDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
