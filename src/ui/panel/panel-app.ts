import type { JobDiscoveryAssessment } from '../../types/discovery';
import { LocalStore } from '../../core/storage/local-store';
import { HideController } from '../../features/filtering/hide-controller';
import { RestoreController } from '../../features/filtering/restore-controller';
import { WhitelistManager } from '../../features/filtering/whitelist';
import { PANEL_SHARED_CSS } from './panel-styles';
import { renderFilterSettingsTab } from './tab-filter-settings';
import { renderHiddenRecordsTab } from './tab-hidden-records';
import { renderJobDiscoveryTab } from './tab-job-discovery';

export type PanelTabId = 'filter-settings' | 'hidden-records' | 'job-discovery';

export interface ControlPanelDependencies {
  store: LocalStore;
  restoreController: RestoreController;
  whitelistManager: WhitelistManager;
  getAssessments?: () =>
    | Promise<{ connected: boolean; items: JobDiscoveryAssessment[] }>
    | { connected: boolean; items: JobDiscoveryAssessment[] };
  initialTab?: PanelTabId;
  hydrateErrorMessage?: string | null;
}

export interface ControlPanelHandle {
  switchTab: (tab: PanelTabId) => Promise<void>;
  refresh: () => Promise<void>;
  unmount: () => void;
}

/**
 * 统一挂载三大 UI 功能区的控制中心组件（同时支持扩展 Popup 与页面内 Shadow DOM 抽屉复用）
 * 严格管理 store.subscribe 生命周期：unmount 时彻底取消订阅并清理状态
 */
export function mountControlPanel(
  rootContainer: HTMLElement,
  deps: ControlPanelDependencies
): ControlPanelHandle {
  const doc = rootContainer.ownerDocument ?? document;
  let activeTab: PanelTabId = deps.initialTab ?? 'filter-settings';
  let unmounted = false;

  rootContainer.innerHTML = '';

  const styleEl = doc.createElement('style');
  styleEl.textContent = PANEL_SHARED_CSS;
  rootContainer.appendChild(styleEl);

  const shell = doc.createElement('div');
  shell.className = 'js-panel-shell';

  const header = doc.createElement('header');
  header.className = 'js-panel-header';
  header.innerHTML = `
    <div>
      <div class="js-brand">🛡️ JobShield 求职安全卫士</div>
      <div class="js-brand-sub">一次配置偏好 · 后台自动防诈与高亮优质岗位 · 纯本地处理</div>
    </div>
  `;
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

  const renderTabsHeader = () => {
    const hiddenCount = deps.restoreController.getActiveHiddenRecords().length;
    const settings = deps.store.getFilterSettings();
    tabsBar.innerHTML = '';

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
        label: '3. 求职偏好与发现'
      }
    ];

    for (const def of tabDefs) {
      const btn = doc.createElement('button');
      btn.type = 'button';
      btn.className = `js-tab-btn ${activeTab === def.id ? 'active' : ''}`;
      btn.setAttribute('data-testid', `nav-tab-${def.id}`);
      btn.textContent = def.label;
      btn.addEventListener('click', () => {
        void switchTab(def.id);
      });
      tabsBar.appendChild(btn);
    }
  };

  const renderActiveBody = async () => {
    if (unmounted) return;
    renderTabsHeader();
    if (activeTab === 'filter-settings') {
      renderFilterSettingsTab(tabContent, deps.store);
    } else if (activeTab === 'hidden-records') {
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
      if (unmounted || activeTab !== 'job-discovery') return;
      renderJobDiscoveryTab(tabContent, deps.store, res.items, {
        isBossPageConnected: res.connected
      });
    }
  };

  const switchTab = async (tab: PanelTabId) => {
    if (unmounted) return;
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
      void renderActiveBody();
    }
  });

  const unmount = () => {
    if (unmounted) return;
    unmounted = true;
    unsubscribeStore();
    rootContainer.innerHTML = '';
  };

  void renderActiveBody();

  return {
    switchTab,
    refresh: renderActiveBody,
    unmount
  };
}

async function queryActiveTabAssessments(): Promise<{
  connected: boolean;
  items: JobDiscoveryAssessment[];
}> {
  if (typeof chrome === 'undefined' || !chrome.tabs?.query) {
    return { connected: false, items: [] };
  }

  return new Promise((resolve) => {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      const activeTab = tabs?.[0];
      if (!activeTab?.id || !activeTab.url?.includes('zhipin.com')) {
        resolve({ connected: false, items: [] });
        return;
      }

      chrome.tabs.sendMessage(
        activeTab.id,
        { type: 'JOBSHIELD_QUERY_PAGE_ASSESSMENTS' },
        (response) => {
          if (chrome.runtime?.lastError || !response?.ok) {
            resolve({ connected: false, items: [] });
            return;
          }
          resolve({
            connected: true,
            items: Array.isArray(response.items) ? response.items : []
          });
        }
      );
    });
  });
}

// 浏览器扩展 Popup 独立窗口自动初始化入口
if (typeof document !== 'undefined') {
  const popupRoot = document.getElementById('jobshield-panel-app');
  if (popupRoot) {
    const store = new LocalStore();
    const whitelistManager = new WhitelistManager(store);
    const hideController = new HideController();
    const restoreController = new RestoreController(store, hideController, whitelistManager);

    void store
      .hydrate()
      .then(() => {
        const handle = mountControlPanel(popupRoot, {
          store,
          restoreController,
          whitelistManager,
          getAssessments: queryActiveTabAssessments
        });
        window.addEventListener(
          'pagehide',
          () => {
            handle.unmount();
            store.dispose();
          },
          { once: true }
        );
      })
      .catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
        const handle = mountControlPanel(popupRoot, {
          store,
          restoreController,
          whitelistManager,
          getAssessments: queryActiveTabAssessments,
          hydrateErrorMessage: msg
        });
        window.addEventListener(
          'pagehide',
          () => {
            handle.unmount();
            store.dispose();
          },
          { once: true }
        );
      });
  }
}
