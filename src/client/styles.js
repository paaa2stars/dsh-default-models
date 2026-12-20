/**
 * Scoped stylesheet matching DSH's native --dsw-* theme tokens (light & dark).
 */

const STYLE_ID = 'dsh-default-models-styles';

const CSS_TEXT = `
.dsh-dm-page {
  display: flex;
  flex-direction: column;
  gap: 28px;
  padding: 8px 0;
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-dm-page-title {
  margin: 0 0 -4px;
  font-size: 18px;
  font-weight: 500;
  line-height: 28px;
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-dm-group {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
}

.dsh-dm-group-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.dsh-dm-group-title {
  margin: 0;
  font-size: 13px;
  font-weight: 500;
  line-height: 22px;
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-dm-group-sub {
  font-size: 12px;
  line-height: 18px;
  color: var(--dsw-alias-label-secondary, #888);
}

.dsh-dm-card {
  border: 0.5px solid var(--dsw-alias-settings-card-stroke, var(--dsw-alias-border-l3, rgba(128, 128, 128, 0.2)));
  border-radius: var(--dsw-radius-xl, 16px);
  background: var(--dsw-alias-settings-card-fill, var(--dsw-alias-bg-layer-1, rgba(128, 128, 128, 0.04)));
  min-width: 0;
  padding: 0 16px;
}

.dsh-dm-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20px;
  flex-wrap: wrap;
  padding: 16px 0;
  border-bottom: 0.5px solid var(--dsw-alias-border-l2, rgba(128, 128, 128, 0.16));
}

.dsh-dm-row:last-child {
  border-bottom: none;
}

.dsh-dm-label-col {
  min-width: 160px;
  flex: 1 1 220px;
}

.dsh-dm-label {
  font-size: 14px;
  font-weight: 400;
  line-height: 20px;
  color: var(--dsw-alias-label-primary, inherit);
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.dsh-dm-label-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-dm-hint {
  font-size: 12px;
  line-height: 18px;
  color: var(--dsw-alias-label-secondary, #888);
  margin-top: 4px;
}

.dsh-dm-item-path {
  font-size: 12px;
  line-height: 18px;
  margin-top: 3px;
  color: var(--dsw-alias-label-secondary, #888);
  font-family: var(--ds-font-family-code, ui-monospace, monospace);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-dm-controls {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.dsh-dm-select {
  height: 34px;
  max-width: 260px;
  min-width: 150px;
  padding: 0 28px 0 12px;
  border-radius: var(--dsw-radius-md, 10px);
  border: none;
  background-color: var(--dsw-alias-interactive-bg-hover, rgba(128, 128, 128, 0.1));
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 16 16' fill='none' stroke='%23888888' stroke-width='1.6' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M4 6l4 4 4-4'/%3E%3C/svg%3E");
  background-repeat: no-repeat;
  background-position: right 10px center;
  appearance: none;
  -webkit-appearance: none;
  color: var(--dsw-alias-label-primary, inherit);
  font: inherit;
  font-size: 13px;
  cursor: pointer;
  outline: none;
}

.dsh-dm-select-effort {
  min-width: 96px;
  max-width: 160px;
}

.dsh-dm-select:focus-visible {
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--dsw-focus-ring-color, #3b82f6) 35%, transparent);
}

.dsh-dm-select:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.dsh-dm-btn {
  height: 30px;
  padding: 0 10px;
  border-radius: var(--dsw-radius-md, 8px);
  border: 0.5px solid var(--dsw-alias-border-l2, rgba(128, 128, 128, 0.25));
  background: transparent;
  color: var(--dsw-alias-label-primary, inherit);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.dsh-dm-btn:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover, rgba(128, 128, 128, 0.12));
}

.dsh-dm-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.dsh-dm-btn-primary {
  border-color: transparent;
  background: var(--dsw-alias-button-primary-fill, #2563eb);
  color: var(--dsw-alias-label-primary-foreground, #fff);
}

.dsh-dm-btn-primary:hover:not(:disabled) {
  background: var(--dsw-alias-button-primary-hover, #1d4ed8);
}

.dsh-dm-btn-ghost {
  border-color: transparent;
  color: var(--dsw-alias-label-secondary, #888);
  padding: 0 8px;
}

.dsh-dm-badge {
  display: inline-flex;
  align-items: center;
  flex-shrink: 0;
  padding: 1px 7px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 500;
  background: var(--dsw-alias-interactive-bg-hover, rgba(128, 128, 128, 0.12));
  color: var(--dsw-alias-label-secondary, #888);
}

.dsh-dm-error {
  padding: 10px 14px;
  border-radius: var(--dsw-radius-md, 10px);
  font-size: 12.5px;
  line-height: 18px;
  color: var(--dsw-alias-state-error-primary, #dc2626);
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary, #dc2626) 10%, transparent);
}

.dsh-dm-warn {
  padding: 10px 14px;
  border-radius: var(--dsw-radius-md, 10px);
  font-size: 12.5px;
  line-height: 18px;
  color: var(--dsw-alias-state-warning-primary, #b45309);
  background: color-mix(in srgb, var(--dsw-alias-state-warning-primary, #f59e0b) 12%, transparent);
}

.dsh-dm-summary-row-expandable {
  cursor: pointer;
  user-select: none;
}

.dsh-dm-chevron {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition: transform 160ms ease;
}

.dsh-dm-chevron-open {
  transform: rotate(180deg);
}

.dsh-dm-priority {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin: -12px 0 0;
  font-size: 12px;
  line-height: 18px;
  color: var(--dsw-alias-label-tertiary, #888);
}

.dsh-dm-priority p {
  margin: 0;
}

.dsh-dm-btn-soft {
  border: none;
  background: var(--dsw-alias-interactive-bg-hover, rgba(128, 128, 128, 0.1));
  padding: 0 12px;
  font-size: 12.5px;
}

.dsh-dm-btn-soft:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover-solid, rgba(128, 128, 128, 0.18));
}

.dsh-dm-provider-subhead {
  padding: 12px 0 4px;
  font-size: 12px;
  font-weight: 500;
  color: var(--dsw-alias-label-secondary, #888);
  border-top: 0.5px solid var(--dsw-alias-border-l2, rgba(128, 128, 128, 0.16));
}

.dsh-dm-empty-row {
  padding: 16px 0;
  font-size: 13px;
  color: var(--dsw-alias-label-secondary, #888);
}

/* Schedule Page Portal Mounts */
.dsh-dm-sched-header {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  margin-left: auto;
  padding: 4px 10px;
  border-radius: var(--dsw-radius-md, 8px);
  border: 1px solid var(--dsw-alias-border-l3, rgba(128, 128, 128, 0.2));
  background: var(--dsw-alias-settings-card-fill, rgba(128, 128, 128, 0.05));
  font-size: 12px;
  color: var(--dsw-alias-label-secondary, #888);
}

.dsh-dm-sched-editor-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-top: 12px;
  padding: 10px 12px;
  border-radius: var(--dsw-radius-md, 8px);
  border: 1px solid var(--dsw-alias-border-l3, rgba(128, 128, 128, 0.2));
  background: var(--dsw-alias-settings-card-fill, rgba(128, 128, 128, 0.04));
}

.dsh-dm-sched-editor-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12.5px;
  font-weight: 500;
  color: var(--dsw-alias-label-primary, inherit);
}

/* Modal */
.dsh-dm-modal-backdrop {
  position: fixed;
  inset: 0;
  z-index: 9999;
  background: rgba(0, 0, 0, 0.45);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
}

.dsh-dm-modal {
  width: 100%;
  max-width: 440px;
  padding: 18px 20px;
  border-radius: var(--dsw-radius-xl, 14px);
  background: var(--dsw-alias-bg-module-platform, var(--dsw-alias-bg-layer-1, #1e1e1e));
  border: 1px solid var(--dsw-alias-border-l2, rgba(128, 128, 128, 0.28));
  box-shadow: 0 18px 48px rgba(0, 0, 0, 0.28);
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-dm-modal-title {
  margin: 0 0 4px;
  font-size: 15px;
  font-weight: 600;
}

.dsh-dm-modal-desc {
  margin: 0 0 14px;
  font-size: 12px;
  color: var(--dsw-alias-label-secondary, #888);
  word-break: break-all;
}

.dsh-dm-modal-footer {
  margin-top: 16px;
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

/* Levels of the workspace 「默认模型」 menu row (workspace-menu.js). The geometry of a native
   submenu card, placed beside the row that opened it and moved up when it would not fit below. */
.dsh-dm-casc-panel {
  --dsh-menu-window-top: 12px;
  position: fixed;
  position-visibility: always;
  top: max(var(--dsh-menu-window-top), min(anchor(top), calc(100dvh - 12px - var(--dsh-dm-casc-height, 0px))));
  left: calc(anchor(right) + 4px);
  right: 12px;
  justify-self: start;
  height: max-content;
  position-try-fallbacks: --dsh-dm-casc-left;
  margin: 0;
  z-index: 1101;
  box-sizing: border-box;
  width: max-content;
  min-width: min(163px, calc(100vw - 24px));
  max-width: min(360px, calc(100vw - anchor(right) - 28px));
  max-height: calc(100dvh - 12px - var(--dsh-menu-window-top));
  padding: 4px;
  display: flex;
  flex-direction: column;
  gap: 0;
  border: 0;
  --dsw-elevation-stroke-color: var(--dsw-alias-border-l1);
  box-shadow: var(--dsw-elevation-prominent);
  --dsh-scrollbar-thumb: var(--dsw-alias-scrollbar-bg-l2);
  --dsh-scrollbar-thumb-hover: var(--dsw-alias-scrollbar-hover-l2);
  --dsh-menu-row-height: 34px;
  color: var(--dsw-alias-label-primary);
}

/* No room on the right: open on the left of the row instead. */
@position-try --dsh-dm-casc-left {
  left: 12px;
  right: calc(anchor(left) + 4px);
  justify-self: end;
  max-width: min(360px, calc(anchor(left) - 28px));
}

.dsh-dm-casc-rows {
  display: flex;
  flex-direction: column;
  min-height: 0;
  overflow-y: auto;
}
`;

export function ensureStyles() {
  if (typeof document === 'undefined') return () => {};
  let el = document.getElementById(STYLE_ID);
  if (!el) {
    el = document.createElement('style');
    el.id = STYLE_ID;
    el.textContent = CSS_TEXT;
    document.head.appendChild(el);
  }
  return () => {
    const existing = document.getElementById(STYLE_ID);
    if (existing) existing.remove();
  };
}
