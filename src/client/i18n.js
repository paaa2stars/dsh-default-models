/**
 * Client-side i18n for `dsh-default-models`.
 *
 * Follows DSH's active UI language via `ctx.locale` (`@deepseek-ai/dsh-client-locale`) when
 * attached, falling back to `document.documentElement.lang` and `navigator.language`.
 * Chinese locales (`zh*`) use Simplified Chinese; all other locales use English.
 */

export const LOCALE_STRINGS = {
  zh: {
    sectionTitle: '默认模型',
    settingsPageAria: '默认模型设置',
    colon: '：',
    followRecent: '跟随最近使用',
    followGlobalDefault: '跟随全局默认',
    followWorkspaceOrGlobal: '跟随工作区 / 全局默认',
    followScheduleDefault: '跟随定时任务默认',
    modelAria: '模型',
    reasoningEffortLabel: '思考强度',
    defaultReasoningEffort: '默认思考强度',
    orphanModel: ({ model, provider }) => `${model} (${provider} · 已不可用)`,
    orphanEffort: ({ effort }) => `${effort}（已不可用）`,
    workspaceMenuSummary: ({ current }) => `默认模型 · ${current || '跟随全局'}`,
    openInSettings: '在设置中打开…',
    workspaceSaveFailed: '设置工作区默认模型失败',
    openSettingsFailed: '没能打开设置，请从侧栏打开「设置 → 默认模型」',
    scheduleDefaultModel: '定时任务默认模型',
    runModel: '运行模型',
    scheduleExistingHint: '修改后立即保存，无需点击任务的保存按钮。',
    scheduleNewHint: '任务创建后将自动使用此处选择的模型。',
    hostOutdatedNotice: ({ clientVersion, hostVersion }) =>
      `插件已更新到 v${clientVersion}，但后台仍在运行旧版${hostVersion ? ` v${hostVersion}` : ''}，部分设置暂时无法保存。请完全退出（⌘Q）并重新打开 DeepSeek Harness。`,
    loadFailed: ({ error }) => `加载失败：${error}`,
    saveFailed: ({ error }) => `保存失败：${error}`,
    groupGeneral: '常规',
    globalDefaultModel: '全局默认模型',
    globalPinnedHint: '已固定，在会话中临时切换模型不会改写全局默认',
    globalUnpinnedHint: '未固定，最近一次在会话中切换的模型会成为全局默认',
    scheduleDefaultHint: '未自定义模型的定时任务使用此模型',
    groupWorkspaces: '工作区默认模型',
    groupWorkspacesSub: '也可在侧栏工作区的「…」菜单中设置',
    loading: '加载中…',
    emptyWorkspaces: '暂无已注册的工作区',
    workspacesSummaryTitle: ({ customized, total }) => `已自定义 ${customized} / ${total} 个工作区`,
    workspacesSummaryHint: '作用于新建和空白会话，未自定义的跟随全局默认',
    groupSchedules: '单个定时任务模型',
    groupSchedulesSub: '也可在「自动化任务」的任务编辑区中设置',
    emptySchedules: '暂无定时任务',
    schedulesSummaryTitle: ({ customized, total }) => `已自定义 ${customized} / ${total} 个定时任务`,
    schedulesSummaryHintScheduleDefault: '未自定义的跟随定时任务默认模型',
    schedulesSummaryHintWorkspaceDefault: '未自定义的跟随工作区 / 全局默认',
    groupReasoning: '模型默认思考强度',
    groupReasoningSub: '未单独指定思考强度时生效',
    emptyReasoning: '暂无支持调节思考强度的模型',
    reasoningSummaryTitle: ({ customized, total }) => `已自定义 ${customized} / ${total} 个模型`,
    reasoningSummaryHint: '仅列出支持调节思考强度的模型，未自定义的跟随供应商默认',
    showCustomizedOnly: '仅显示已自定义',
    collapse: '收起',
    showAll: '显示全部',
    reset: '重置',
    followProviderDefault: ({ label }) => `跟随供应商默认：${label}`,
    unspecified: '未指定',
    modelReasoningAria: ({ modelName }) => `${modelName} 默认思考强度`,
    priorityModel: '模型优先级：单个定时任务 ＞ 定时任务默认 ＞ 工作区默认 ＞ 全局默认',
    priorityEffort: '思考强度优先级：手动选择 ＞ 模型默认思考强度 ＞ 供应商默认',
    statusActive: '已启用',
    statusPaused: '已暂停',
    statusDisabled: '已停用',
    statusCompleted: '已完成',
    statusUnknown: '未知',
  },
  en: {
    sectionTitle: 'Default models',
    settingsPageAria: 'Default models settings',
    colon: ': ',
    followRecent: 'Follow recently used',
    followGlobalDefault: 'Follow global default',
    followWorkspaceOrGlobal: 'Follow workspace / global default',
    followScheduleDefault: 'Follow schedule default',
    modelAria: 'Model',
    reasoningEffortLabel: 'Reasoning effort',
    defaultReasoningEffort: 'Default reasoning effort',
    orphanModel: ({ model, provider }) => `${model} (${provider} · unavailable)`,
    orphanEffort: ({ effort }) => `${effort} (unavailable)`,
    workspaceMenuSummary: ({ current }) => `Default model · ${current || 'Follow global'}`,
    openInSettings: 'Open in Settings…',
    workspaceSaveFailed: 'Failed to set workspace default model',
    openSettingsFailed: 'Could not open Settings. Open Settings → Default models from the sidebar.',
    scheduleDefaultModel: 'Schedule default model',
    runModel: 'Run model',
    scheduleExistingHint: "Saved immediately — no need to click the task's Save button.",
    scheduleNewHint: 'Applied automatically once the task is created.',
    hostOutdatedNotice: ({ clientVersion, hostVersion }) =>
      `Plugin updated to v${clientVersion}, but the background host is still running an older version${hostVersion ? ` (v${hostVersion})` : ''}, so some settings cannot be saved yet. Fully quit and reopen DeepSeek Harness.`,
    loadFailed: ({ error }) => `Failed to load: ${error}`,
    saveFailed: ({ error }) => `Failed to save: ${error}`,
    groupGeneral: 'General',
    globalDefaultModel: 'Global default model',
    globalPinnedHint: 'Pinned — switching models in a session will not overwrite the global default',
    globalUnpinnedHint: 'Unpinned — the last model selected in a session becomes the global default',
    scheduleDefaultHint: 'Used by scheduled tasks without a custom model',
    groupWorkspaces: 'Workspace default models',
    groupWorkspacesSub: 'Also available in each workspace\'s "…" menu in the sidebar',
    loading: 'Loading…',
    emptyWorkspaces: 'No registered workspaces',
    workspacesSummaryTitle: ({ customized, total }) =>
      `${customized} of ${total} ${total === 1 ? 'workspace' : 'workspaces'} customized`,
    workspacesSummaryHint: 'Applies to new and blank sessions; others follow the global default',
    groupSchedules: 'Per-task schedule models',
    groupSchedulesSub: 'Also available in the task editor on the Automations page',
    emptySchedules: 'No scheduled tasks',
    schedulesSummaryTitle: ({ customized, total }) =>
      `${customized} of ${total} ${total === 1 ? 'scheduled task' : 'scheduled tasks'} customized`,
    schedulesSummaryHintScheduleDefault: 'Others follow the schedule default model',
    schedulesSummaryHintWorkspaceDefault: 'Others follow the workspace / global default',
    groupReasoning: 'Per-model default reasoning effort',
    groupReasoningSub: 'Applied when no reasoning effort is explicitly chosen',
    emptyReasoning: 'No models support configurable reasoning effort',
    reasoningSummaryTitle: ({ customized, total }) =>
      `${customized} of ${total} ${total === 1 ? 'model' : 'models'} customized`,
    reasoningSummaryHint: 'Only models with configurable reasoning effort are listed; others follow the provider default',
    showCustomizedOnly: 'Show customized only',
    collapse: 'Collapse',
    showAll: 'Show all',
    reset: 'Reset',
    followProviderDefault: ({ label }) => `Follow provider default: ${label}`,
    unspecified: 'Unspecified',
    modelReasoningAria: ({ modelName }) => `${modelName} default reasoning effort`,
    priorityModel: 'Model priority: Per-task schedule > Schedule default > Workspace default > Global default',
    priorityEffort: 'Reasoning effort priority: Manual pick > Model default > Provider default',
    statusActive: 'Active',
    statusPaused: 'Paused',
    statusDisabled: 'Disabled',
    statusCompleted: 'Completed',
    statusUnknown: 'Unknown',
  },
};

let attachedLocaleService = null;
let attachedLocaleUnsub = null;
const localeListeners = new Set();

function notifyLocaleListeners() {
  for (const fn of localeListeners) {
    try {
      fn();
    } catch {
      // Isolate listener errors.
    }
  }
}

export function normalizeLocaleCode(raw) {
  if (typeof raw !== 'string') return 'en';
  return raw.trim().toLowerCase().startsWith('zh') ? 'zh' : 'en';
}

function readRawLocale() {
  try {
    const snap = attachedLocaleService?.getSnapshot?.();
    if (typeof snap?.active === 'string' && snap.active.trim()) return snap.active;
  } catch {
    // Fall through to alternative accessors.
  }
  try {
    const loc = attachedLocaleService?.getLocale?.();
    if (typeof loc?.active === 'string' && loc.active.trim()) return loc.active;
    if (typeof loc === 'string' && loc.trim()) return loc;
  } catch {
    // Fall through to DOM / browser language.
  }
  if (typeof document !== 'undefined') {
    const docLang = document.documentElement?.lang;
    if (typeof docLang === 'string' && docLang.trim()) return docLang;
  }
  if (typeof navigator !== 'undefined' && typeof navigator.language === 'string' && navigator.language.trim()) {
    return navigator.language;
  }
  return 'en';
}

/**
 * Attach (or detach with `null`) DSH's `ctx.locale` service.
 * @param {any} service
 */
export function attachLocale(service) {
  const next = service || null;
  if (next === attachedLocaleService) return;
  if (attachedLocaleUnsub) {
    try {
      attachedLocaleUnsub();
    } catch {
      // Ignore cleanup errors.
    }
    attachedLocaleUnsub = null;
  }
  attachedLocaleService = next;
  if (attachedLocaleService && typeof attachedLocaleService.subscribe === 'function') {
    attachedLocaleUnsub = attachedLocaleService.subscribe(() => {
      notifyLocaleListeners();
    });
  }
  notifyLocaleListeners();
}

export function getLocaleCode() {
  return normalizeLocaleCode(readRawLocale());
}

export function subscribeLocale(listener) {
  localeListeners.add(listener);
  return () => {
    localeListeners.delete(listener);
  };
}

export function useLocale(React) {
  return React.useSyncExternalStore(subscribeLocale, getLocaleCode, getLocaleCode);
}

/**
 * Translate a UI copy key for the active (or specified) locale.
 * @param {keyof typeof LOCALE_STRINGS.en} key
 * @param {Record<string, any>} [params]
 * @param {'zh' | 'en'} [locale]
 */
export function t(key, params, locale) {
  const lang = locale ? normalizeLocaleCode(locale) : getLocaleCode();
  const dict = LOCALE_STRINGS[lang] || LOCALE_STRINGS.en;
  const entry = dict[key] ?? LOCALE_STRINGS.en[key];
  if (typeof entry === 'function') return entry(params || {});
  return typeof entry === 'string' ? entry : String(key);
}
