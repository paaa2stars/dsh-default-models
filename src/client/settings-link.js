/**
 * Opening 设置 → 默认模型 from the Workspace menu.
 *
 * DSH hands `openSettings(sectionId)` only to its own settings button and to the account notices,
 * so a plugin cannot open one of its sections through a service. The settings shell does register
 * the `settings.open` command, which opens the panel, and its navigation lists every section under
 * its label: choosing the row labelled like this plugin's section lands on the page. Neither step
 * is a public API, so both read what the shell currently looks like; when the panel cannot be
 * opened at all, the caller is told.
 */

import { LOCALE_STRINGS, t } from './i18n.js';

/** Label of this plugin's `settings.section` in the active UI language. */
export function getSectionLabel(locale) {
  return t('sectionTitle', undefined, locale);
}

/** How long the settings navigation is awaited after the panel was asked to open. */
const NAVIGATION_WAIT_MS = 2000;

function navigationRow() {
  const activeLabel = getSectionLabel();
  const knownLabels = new Set([activeLabel, LOCALE_STRINGS.zh.sectionTitle, LOCALE_STRINGS.en.sectionTitle]);
  let fallback = null;
  for (const button of document.querySelectorAll('nav button')) {
    const label = button.textContent.trim();
    if (label === activeLabel) return button;
    if (!fallback && knownLabels.has(label)) fallback = button;
  }
  return fallback;
}

/**
 * Ask the settings panel to open on 默认模型.
 *
 * Returns right away with whether the panel was asked to open: the navigation row is then chosen
 * once it is on screen, or not at all when the panel does not come up.
 *
 * @param {any} ctx - Client context; its `shortcuts` service holds the shell's `settings.open` command.
 * @returns {boolean}
 */
export function openDefaultModelsSettings(ctx) {
  // `registry` is the service's own command table; it runs a command the way the native menu does.
  const registry = ctx.get?.('shortcuts')?.registry;
  let opening = false;
  if (typeof registry?.invoke === 'function') {
    // With no modal up the command opens the panel; when the panel is already up it stays open.
    registry.invoke('settings.open', { modal: null, region: 'page', target: null });
    opening = true;
  } else {
    // Without the command, the shell's own trigger button at the sidebar foot opens the panel.
    const trigger = document.querySelector('button[aria-haspopup="dialog"][aria-expanded="false"]');
    trigger?.click();
    opening = trigger !== null;
  }
  if (!opening) return false;

  const deadline = performance.now() + NAVIGATION_WAIT_MS;
  const choose = () => {
    const row = navigationRow();
    if (row) row.click();
    else if (performance.now() < deadline) requestAnimationFrame(choose);
  };
  requestAnimationFrame(choose);
  return true;
}
