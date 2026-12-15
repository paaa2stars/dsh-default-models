/**
 * Scoped stylesheet matching DSH's native --dsw-* theme tokens (light & dark).
 */

const STYLE_ID = 'dsh-default-models-styles';

const CSS_TEXT = `
.dsh-dm-card {
  margin-top: 0;
  padding: 16px 18px;
  border-radius: var(--dsw-radius-lg, 12px);
  background: var(--dsw-alias-settings-card-fill, var(--dsw-alias-bg-layer-1, rgba(128, 128, 128, 0.06)));
  border: 1px solid var(--dsw-alias-settings-card-stroke, var(--dsw-alias-border-l3, rgba(128, 128, 128, 0.2)));
  color: var(--dsw-alias-label-primary, inherit);
  font-size: 13px;
  line-height: 1.5;
}

.dsh-dm-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 14px;
}

.dsh-dm-title {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-dm-subtitle {
  margin: 3px 0 0;
  font-size: 12px;
  color: var(--dsw-alias-label-secondary, #888);
}

.dsh-dm-section {
  padding: 12px 0;
  border-top: 1px solid var(--dsw-alias-border-l3, rgba(128, 128, 128, 0.16));
}

.dsh-dm-section:first-of-type {
  padding-top: 10px;
}

.dsh-dm-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.dsh-dm-row + .dsh-dm-row {
  margin-top: 10px;
}

.dsh-dm-label-col {
  min-width: 160px;
  flex: 1 1 220px;
}

.dsh-dm-label {
  font-size: 13px;
  font-weight: 500;
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-dm-hint {
  font-size: 12px;
  color: var(--dsw-alias-label-secondary, #888);
  margin-top: 2px;
}

.dsh-dm-controls {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.dsh-dm-select {
  height: 32px;
  max-width: 280px;
  min-width: 170px;
  padding: 0 26px 0 10px;
  border-radius: var(--dsw-radius-md, 8px);
  border: 1px solid var(--dsw-alias-border-l2, rgba(128, 128, 128, 0.28));
  background: var(--dsw-alias-bg-module-platform, var(--dsw-alias-bg-layer-1, transparent));
  color: var(--dsw-alias-label-primary, inherit);
  font: inherit;
  font-size: 12.5px;
  cursor: pointer;
  outline: none;
}

.dsh-dm-select-effort {
  min-width: 96px;
  max-width: 135px;
}

.dsh-dm-select:focus-visible {
  border-color: var(--dsw-focus-ring-color, #3b82f6);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--dsw-focus-ring-color, #3b82f6) 25%, transparent);
}

.dsh-dm-select:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.dsh-dm-btn {
  height: 30px;
  padding: 0 10px;
  border-radius: var(--dsw-radius-md, 8px);
  border: 1px solid var(--dsw-alias-border-l2, rgba(128, 128, 128, 0.25));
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

@keyframes dsh-dm-spin {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}

.dsh-dm-spin {
  animation: dsh-dm-spin 850ms linear infinite;
}

.dsh-dm-toggle {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  cursor: pointer;
  user-select: none;
  font-size: 12.5px;
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-dm-toggle input[type="checkbox"] {
  width: 15px;
  height: 15px;
  accent-color: var(--dsw-alias-button-primary-fill, #2563eb);
  cursor: pointer;
}

.dsh-dm-list {
  margin-top: 8px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.dsh-dm-list-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
  padding: 8px 10px;
  border-radius: var(--dsw-radius-md, 8px);
  border: 1px solid var(--dsw-alias-border-l3, rgba(128, 128, 128, 0.16));
  background: var(--dsw-alias-bg-module-platform, transparent);
}

.dsh-dm-item-meta {
  min-width: 150px;
  flex: 1 1 200px;
  overflow: hidden;
}

.dsh-dm-item-title {
  font-size: 13px;
  font-weight: 500;
  color: var(--dsw-alias-label-primary, inherit);
  display: flex;
  align-items: center;
  gap: 6px;
}

.dsh-dm-item-path {
  font-size: 11.5px;
  color: var(--dsw-alias-label-tertiary, #999);
  font-family: var(--ds-font-family-code, ui-monospace, monospace);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-dm-badge {
  display: inline-flex;
  align-items: center;
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 500;
  background: var(--dsw-alias-interactive-bg-hover, rgba(128, 128, 128, 0.14));
  color: var(--dsw-alias-label-secondary, #888);
}

.dsh-dm-badge-active {
  color: var(--dsw-alias-state-business-primary, #2563eb);
}

.dsh-dm-error {
  margin-top: 8px;
  padding: 7px 10px;
  border-radius: var(--dsw-radius-sm, 6px);
  font-size: 12px;
  color: var(--dsw-alias-state-error-primary, #dc2626);
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary, #dc2626) 10%, transparent);
}

.dsh-dm-priority {
  margin-top: 12px;
  padding-top: 10px;
  border-top: 1px solid var(--dsw-alias-border-l3, rgba(128, 128, 128, 0.16));
  font-size: 11.5px;
  color: var(--dsw-alias-label-tertiary, #999);
}

.dsh-dm-fold-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--dsw-alias-label-primary, inherit);
  font: inherit;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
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
