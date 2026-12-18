import { getBuildInfo } from '../../core/build-info';
import {
  diagnosticRows,
  report,
  failed,
  record,
  watchErrors,
  uiError
} from '../../core/diagnostics';
import type {
  BossNativeSearchCriteria,
  DiscoveryPageSnapshot,
  JobDiscoveryAssessment
} from '../../types/discovery';
import { LocalStore } from '../../core/storage/local-store';
import type {
  JobActivationAction,
  JobActivationResult
} from '../../features/discovery/native-job-bridge';
import type { ApplyBossSearchResult } from '../../features/discovery/search-assistant';
import { HideController } from '../../features/filtering/hide-controller';
import { RestoreController } from '../../features/filtering/restore-controller';
import { WhitelistManager } from '../../features/filtering/whitelist';
import { PANEL_SHARED_CSS } from './panel-styles';
import { renderFilterSettingsTab } from './tab-filter-settings';
import { renderHiddenRecordsTab } from './tab-hidden-records';
import { renderJobDiscoveryTab } from './tab-job-discovery';

export type PanelTabId = 'filter-settings' | 'hidden-records' | 'job-discovery';

export interface PageAssessmentsPayload {
  connected: boolean;
  items: JobDiscoveryAssessment[];
  snapshot?: DiscoveryPageSnapshot;
}

export interface ControlPanelDependencies {
  store: LocalStore;
  restoreController: RestoreController;
  whitelistManager: WhitelistManager;
  getAssessments?: () => Promise<PageAssessmentsPayload> | PageAssessmentsPayload;
  onActivateJob?: (
    jobId: string,
    action: JobActivationAction
  ) => Promise<JobActivationResult> | JobActivationResult;
  onManualRefresh?: () => Promise<void> | void;
  onApplyBossSearch?: (
    criteria: BossNativeSearchCriteria
  ) => Promise<ApplyBossSearchResult> | ApplyBossSearchResult;
  onMinimizeDrawer?: () => void;
  initialTab?: PanelTabId;
  hydrateErrorMessage?: string | null;
}

export interface ControlPanelHandle {
  switchTab: (tab: PanelTabId, options?: { expandPreferences?: boolean }) => Promise<void>;
  getActiveTab: () => PanelTabId;
  refresh: () => Promise<void>;
  unmount: () => void;
}

/**
 * 统一挂载三大 UI 功能区的控制中心组件（同时支持扩展 Popup 与页面内 Shadow DOM 发现中心复用）
 * 严格管理 store.subscribe 生命周期：unmount 时彻底取消订阅并清理状态
 */
export function mountControlPanel(
  rootContainer: HTMLElement,
  deps: ControlPanelDependencies
): ControlPanelHandle {
  const doc = rootContainer.ownerDocument ?? document;
  let activeTab: PanelTabId = deps.initialTab ?? 'filter-settings';
  let unmounted = false;
  let revision = 0;
  let forceExpandPreferencesOnce = false;

  rootContainer.innerHTML = '';

  const styleEl = doc.createElement('style');
  styleEl.textContent = PANEL_SHARED_CSS;
  rootContainer.appendChild(styleEl);

  const shell = doc.createElement('div');
  shell.className = 'js-panel-shell';

  const buildInfo = getBuildInfo();
  const header = doc.createElement('header');
  header.className = 'js-panel-header';
  const brandWrap = doc.createElement('div');
  brandWrap.innerHTML = `
    <div class="js-brand">🛡️ JobShield 求职安全卫士 <span style="font-size:11px;font-weight:500;opacity:0.86;" data-testid="header-version-badge">v${buildInfo.productVersion}</span></div>
    <div class="js-brand-sub">一次配置 · 自动发现真实岗位 · 原生职位定位与沟通 · 纯本地处理</div>
  `;
  header.appendChild(brandWrap);

  if (deps.onMinimizeDrawer) {
    const minBtn = doc.createElement('button');
    minBtn.type = 'button';
    minBtn.className = 'js-secondary-btn';
    minBtn.setAttribute('data-testid', 'drawer-minimize-btn');
    minBtn.textContent = '收起 ▾';
    minBtn.addEventListener('click', () => {
      deps.onMinimizeDrawer?.();
    });
    header.appendChild(minBtn);
  }
  shell.appendChild(header);

  if (deps.hydrateErrorMessage) {
    const errBanner = doc.createElement('div');
    errBanner.className = 'js-risk-alert';
    errBanner.setAttribute('data-testid', 'panel-hydrate-error');
    errBanner.style.marginBottom = '10px';
    errBanner.textContent = `⚠️ 本地配置读取异常：${deps.hydrateErrorMessage}`;
    shell.appendChild(errBanner);
  }

  const tabsBar = doc.createElement('nav');
  tabsBar.className = 'js-tabs';

  const tabContent = doc.createElement('main');
  tabContent.setAttribute('data-testid', 'panel-tab-content');

  const renderTabsHeader = (discoveredCount?: number) => {
    const hiddenCount = deps.restoreController.getActiveHiddenRecords().length;
    const settings = deps.store.getFilterSettings();
    tabsBar.innerHTML = '';

    const discoveryLabel =
      typeof discoveredCount === 'number' && discoveredCount > 0
        ? `3. 岗位发现 (${discoveredCount})`
        : '3. 求职偏好与发现';

    const tabDefs: Array<{ id: PanelTabId; label: string }> = [
      {
        id: 'filter-settings',
        label: `1. 自动拦截 (${settings.enabled ? '开启' : '暂停'})`
      },
      {
        id: 'hidden-records',
        label: `2. 已隐藏 (${hiddenCount})`
      },
      {
        id: 'job-discovery',
        label: discoveryLabel
      }
    ];

    for (const def of tabDefs) {
      const btn = doc.createElement('button');
      btn.type = 'button';
      btn.className = `js-tab-btn ${activeTab === def.id ? 'active' : ''}`;
      btn.setAttribute('data-testid', `nav-tab-${def.id}`);
      btn.textContent = def.label;
      btn.addEventListener('click', () => {
        void switchTab(def.id).catch(uiError);
      });
      tabsBar.appendChild(btn);
    }
  };

  const renderActiveBody = async () => {
    if (unmounted) return;
    const version = ++revision;
    if (activeTab === 'filter-settings') {
      renderTabsHeader();
      renderFilterSettingsTab(tabContent, deps.store);
    } else if (activeTab === 'hidden-records') {
      renderTabsHeader();
      renderHiddenRecordsTab(
        tabContent,
        deps.store,
        deps.restoreController,
        deps.whitelistManager
      );
    } else {
      const res = deps.getAssessments
        ? await deps.getAssessments()
        : { connected: false, items: [] };
      if (unmounted || revision !== version || activeTab !== 'job-discovery') return;
      const expandNow = forceExpandPreferencesOnce;
      forceExpandPreferencesOnce = false;
      const count = res.snapshot ? res.snapshot.totalCount : res.items.length;
      renderTabsHeader(count);
      renderJobDiscoveryTab(tabContent, deps.store, res.items, {
        isBossPageConnected: res.connected,
        snapshot: res.snapshot,
        forceExpandPreferences: expandNow,
        onActivateJob: deps.onActivateJob,
        onManualRefresh: deps.onManualRefresh,
        onApplyBossSearch: deps.onApplyBossSearch
      });
    }
  };

  const switchTab = async (tab: PanelTabId, options?: { expandPreferences?: boolean }) => {
    if (unmounted) return;
    if (options?.expandPreferences) {
      forceExpandPreferencesOnce = true;
    }
    if (activeTab !== tab) {
      tabContent.innerHTML = '';
    }
    activeTab = tab;
    await renderActiveBody();
  };

  shell.appendChild(tabsBar);
  shell.appendChild(tabContent);
  rootContainer.appendChild(shell);

  const unsubscribeStore = deps.store.subscribe(() => {
    if (!unmounted) {
      void renderActiveBody().catch(uiError);
    }
  });

  const unmount = () => {
    if (unmounted) return;
    unmounted = true;
    unsubscribeStore();
    rootContainer.innerHTML = '';
  };

  void renderActiveBody().catch(uiError);

  return {
    switchTab,
    getActiveTab: () => activeTab,
    refresh: renderActiveBody,
    unmount
  };
}

async function resolveActiveBossTabId(): Promise<number | null> {
  if (typeof chrome === 'undefined' || !chrome.runtime?.id || !chrome.tabs?.query) {
    return null;
  }
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !tab.url) return null;
  try {
    const host = new URL(tab.url).hostname;
    if (/(^|\.)zhipin\.com$/.test(host) || host === '127.0.0.1' || host === 'localhost') {
      return tab.id;
    }
  } catch {
    return null;
  }
  return null;
}

async function queryActiveTabAssessments(): Promise<PageAssessmentsPayload> {
  const offline: PageAssessmentsPayload = { connected: false, items: [] };
  let phase: 'query' | 'sendMessage' = 'query';
  try {
    const tabId = await resolveActiveBossTabId();
    if (!tabId) return offline;
    phase = 'sendMessage';
    const res = await chrome.tabs.sendMessage(tabId, {
      type: 'JOBSHIELD_QUERY_PAGE_ASSESSMENTS'
    });
    return res?.ok
      ? {
          connected: true,
          items: Array.isArray(res.items) ? res.items : [],
          snapshot: res.snapshot
        }
      : offline;
  } catch (err) {
    failed('runtime', phase, err);
    return offline;
  }
}

async function activateJobInActiveTab(
  jobId: string,
  action: JobActivationAction
): Promise<JobActivationResult> {
  try {
    const tabId = await resolveActiveBossTabId();
    if (!tabId) {
      return {
        ok: false,
        jobId,
        mode: 'unavailable',
        detailVerified: false,
        detailUrl: null,
        message: '未检测到当前激活的 BOSS 直聘标签页。'
      };
    }
    const res = await chrome.tabs.sendMessage(tabId, {
      type: 'JOBSHIELD_ACTIVATE_DISCOVERED_JOB',
      jobId,
      action
    });
    if (res?.result) {
      return res.result as JobActivationResult;
    }
  } catch (err) {
    failed('runtime', 'sendMessage', err);
  }
  return {
    ok: false,
    jobId,
    mode: 'unavailable',
    detailVerified: false,
    detailUrl: null,
    message: '无法连接当前页面执行岗位定位，请刷新 BOSS 页面后重试。'
  };
}

async function triggerManualRefreshInActiveTab(): Promise<void> {
  try {
    const tabId = await resolveActiveBossTabId();
    if (!tabId) return;
    await chrome.tabs.sendMessage(tabId, { type: 'JOBSHIELD_MANUAL_RESCAN' });
  } catch (err) {
    failed('runtime', 'sendMessage', err);
  }
}

async function applySearchInActiveTab(
  criteria: BossNativeSearchCriteria
): Promise<ApplyBossSearchResult> {
  try {
    const tabId = await resolveActiveBossTabId();
    if (!tabId) {
      return {
        ok: false,
        method: 'no_applicable_controls',
        appliedConditions: [],
        localOnlyNotes: [],
        unmatchedPlatformControls: [],
        targetUrl: null,
        message: '未检测到已打开的 BOSS 直聘标签页，请先打开 BOSS 页面后再应用搜索条件。'
      };
    }
    const res = await chrome.tabs.sendMessage(tabId, {
      type: 'JOBSHIELD_APPLY_BOSS_SEARCH',
      criteria
    });
    if (res?.result) {
      return res.result as ApplyBossSearchResult;
    }
  } catch (err) {
    failed('runtime', 'sendMessage', err);
  }
  return {
    ok: false,
    method: 'no_applicable_controls',
    appliedConditions: [],
    localOnlyNotes: [],
    unmatchedPlatformControls: [],
    targetUrl: null,
    message: '无法与当前 BOSS 页面通信，请刷新页面后重试。'
  };
}

function diagnosticsView(doc: Document) {
  const info = getBuildInfo();
  const box = doc.createElement('details');
  box.style.cssText = 'padding:10px;background:white;font:13px system-ui';
  box.innerHTML = `<summary>本地诊断 · v${info.productVersion} (${info.gitCommit}) · 最近 160 条</summary><p>区分扩展版本、页面脚本、Service Worker 与 Popup 生命周期。导出不含页面正文。</p><button>刷新记录</button> <button>导出 JSON</button> <button>清空记录</button><pre style="white-space:pre-wrap;max-height:200px;overflow:auto"></pre>`;
  const output = box.querySelector('pre')!;
  let generation = 0;
  const load = async (index: number) => {
    const token = ++generation;
    try {
      const data = report(await diagnosticRows(index === 2));
      if (token !== generation || !box.isConnected) return;
      output.textContent =
        data.records
          .slice()
          .reverse()
          .map((r) =>
            [
              new Date(r.time).toLocaleString(),
              `[${r.scriptContext}@v${r.productVersion}]`,
              r.route,
              r.module,
              r.eventType,
              r.callStage,
              r.lifecycleState,
              r.errorSummary
            ]
              .filter(Boolean)
              .join(' ')
          )
          .join('\n') || '暂无记录';
      if (index === 1) {
        const a = doc.createElement('a');
        a.href = URL.createObjectURL(
          new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
        );
        a.download = 'JobShield-diagnostics.json';
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 30000);
      }
    } catch (err) {
      output.textContent = '诊断存储不可用，请重新打开扩展。';
      uiError(err);
    }
  };
  box.ontoggle = () => {
    if (box.open) void load(0);
  };
  box.querySelectorAll('button').forEach((b, i) => (b.onclick = () => void load(i)));
  return box;
}

async function popup(root: HTMLElement) {
  let closed = false;
  let handle: ControlPanelHandle | undefined;
  let store: LocalStore | undefined;
  let runtimeChannel: typeof chrome.runtime.onMessage | undefined;
  const onDiscoveryBroadcast = (msg: { type?: string }) => {
    if (!closed && msg?.type === 'JOBSHIELD_DISCOVERY_UPDATED') {
      void handle?.refresh().catch(uiError);
    }
    return false;
  };

  function close() {
    if (closed) return;
    closed = true;
    detach();
    try {
      runtimeChannel?.removeListener(onDiscoveryBroadcast);
    } catch (err) {
      failed('runtime', 'dispose', err);
    }
    runtimeChannel = undefined;
    handle?.unmount();
    store?.dispose();
    record('panel', 'stop', 'pagehide');
  }
  const detach = watchErrors(window, 'panel', close);
  window.addEventListener('pagehide', close, { once: true });
  record('panel', 'start', 'init');
  root.before(diagnosticsView(document));
  store = new LocalStore();
  let message: string | undefined;
  try {
    await store.hydrate();
  } catch (err) {
    failed('storage', 'hydrate', err);
    message = '读取失败，请查看本地诊断';
  }
  if (closed) return;

  try {
    if (typeof chrome !== 'undefined' && chrome.runtime?.id) {
      runtimeChannel = chrome.runtime.onMessage;
      runtimeChannel?.addListener(onDiscoveryBroadcast);
    }
  } catch (err) {
    failed('runtime', 'onMessage', err);
  }

  const initialPayload = await queryActiveTabAssessments();
  if (closed) return;

  const whitelistManager = new WhitelistManager(store);
  handle = mountControlPanel(root, {
    store,
    whitelistManager,
    restoreController: new RestoreController(store, new HideController(), whitelistManager),
    initialTab: initialPayload.connected ? 'job-discovery' : 'filter-settings',
    getAssessments: queryActiveTabAssessments,
    onActivateJob: async (jobId, action) => {
      const res = await activateJobInActiveTab(jobId, action);
      await handle?.refresh();
      return res;
    },
    onManualRefresh: async () => {
      await triggerManualRefreshInActiveTab();
      await handle?.refresh();
    },
    onApplyBossSearch: applySearchInActiveTab,
    hydrateErrorMessage: message
  });
}

if (typeof document !== 'undefined' && location.protocol === 'chrome-extension:') {
  const root = document.getElementById('jobshield-panel-app');
  if (root) void popup(root).catch(uiError);
}
