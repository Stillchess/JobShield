import { getBuildInfo } from '../../core/build-info';
import { uiError } from '../../core/diagnostics';
import type {
  BossNativeSearchCriteria,
  DiscoveryPageSnapshot,
  JobDiscoveryAssessment,
  SortMode
} from '../../types/discovery';
import { LocalStore } from '../../core/storage/local-store';
import { DiscoverySessionStore } from '../../features/discovery/discovery-store';
import { formatSortModeLabel } from '../../features/discovery/job-ranking';
import type {
  JobActivationAction,
  JobActivationResult
} from '../../features/discovery/native-job-bridge';
import { hasConfiguredUserPreferences } from '../../features/discovery/preference-model';
import type { ApplyBossSearchResult } from '../../features/discovery/search-assistant';
import { RestoreController } from '../../features/filtering/restore-controller';
import { WhitelistManager } from '../../features/filtering/whitelist';
import {
  mountControlPanel,
  type ControlPanelHandle,
  type PanelTabId
} from '../panel/panel-app';

export const TOOLBAR_HOST_ID = 'jobshield-floating-toolbar-host';

const TOOLBAR_CSS = `
:host {
  all: initial;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
  font-size: 12px;
  color: #1e293b;
}

.js-float-bar {
  position: fixed;
  right: 14px;
  bottom: 14px;
  z-index: 2147483640;
  background: rgba(15, 23, 42, 0.94);
  backdrop-filter: blur(6px);
  color: #f8fafc;
  border-radius: 999px;
  padding: 5px 10px;
  box-shadow: 0 4px 16px rgba(15, 23, 42, 0.22);
  display: flex;
  align-items: center;
  gap: 6px;
}

.js-toolbar-ver {
  font-size: 10.5px;
  font-weight: 700;
  color: #94a3b8;
  padding: 1px 5px;
  border-right: 1px solid rgba(255, 255, 255, 0.16);
  user-select: none;
}

.js-pill-btn {
  appearance: none;
  border: 1px solid rgba(255, 255, 255, 0.18);
  background: rgba(255, 255, 255, 0.09);
  color: #f8fafc;
  border-radius: 999px;
  padding: 3px 8px;
  font-size: 11px;
  cursor: pointer;
  white-space: nowrap;
}

.js-pill-btn:hover {
  background: rgba(255, 255, 255, 0.2);
}

.js-pill-btn.discovery-pill {
  border-color: #34d399;
  color: #d1fae5;
  font-weight: 600;
}

.js-pill-btn.needs-pref {
  border-color: #38bdf8;
  color: #bae6fd;
}

.js-sort-select {
  background: #1e293b;
  color: #f8fafc;
  border: 1px solid rgba(255, 255, 255, 0.2);
  border-radius: 999px;
  padding: 2px 7px;
  font-size: 11px;
  cursor: pointer;
}

/* 右下角紧凑岗位发现中心停靠窗（最大高度限制在视口下半区，绝不遮挡 BOSS 右上原生职位详情标题与“立即沟通”按钮） */
.js-drawer-backdrop {
  position: fixed;
  right: 14px;
  bottom: 50px;
  width: 396px;
  max-width: calc(100vw - 28px);
  max-height: min(500px, 56vh);
  overflow-y: auto;
  z-index: 2147483641;
  background: #f8fafc;
  border: 1px solid #cbd5e1;
  border-radius: 12px;
  box-shadow: 0 12px 32px rgba(15, 23, 42, 0.24);
}

.js-drawer-hidden {
  display: none !important;
}
`;

export interface PageToolbarParams {
  store: LocalStore;
  discoveryStore?: DiscoverySessionStore;
  restoreController: RestoreController;
  whitelistManager: WhitelistManager;
  getAssessments: () => JobDiscoveryAssessment[];
  onActivateJob?: (
    jobId: string,
    action: JobActivationAction
  ) => Promise<JobActivationResult> | JobActivationResult;
  onManualRefresh?: () => Promise<void> | void;
  onApplyBossSearch?: (
    criteria: BossNativeSearchCriteria
  ) => Promise<ApplyBossSearchResult> | ApplyBossSearchResult;
}

/**
 * 页面右下角轻量 Shadow DOM 悬浮胶囊与自动岗位发现中心（JobShield 2.1）：
 * - 悬浮工具栏直接显示当前扩展版本号与实时发现岗位数
 * - 页面首次识别出真实可见岗位后，右侧发现中心自动展开并实时显示岗位列表（无需任何手动点击生成）
 * - 支持一键收起，且高度严格受控于下半视口，绝不遮挡 BOSS 右侧职位标题、薪资与原生“立即沟通”按钮
 * - 严格管理 store.subscribe 与 discoveryStore.subscribe 生命周期，unmount 时彻底释放
 */
export class PageToolbar {
  private hostEl: HTMLElement | null = null;
  private drawerEl: HTMLElement | null = null;
  private drawerOpen = false;
  private wasAutoOpened = false;
  private userMinimizedRoute: string | null = null;
  private syncBarFn: (() => void) | null = null;
  private panelHandle: ControlPanelHandle | null = null;
  private unsubscribeStore: (() => void) | null = null;
  private unsubscribeDiscovery: (() => void) | null = null;
  private readonly store: LocalStore;
  private readonly discoveryStore?: DiscoverySessionStore;
  private readonly restoreController: RestoreController;
  private readonly whitelistManager: WhitelistManager;
  private readonly getAssessments: () => JobDiscoveryAssessment[];
  private readonly onActivateJob?: PageToolbarParams['onActivateJob'];
  private readonly onManualRefresh?: PageToolbarParams['onManualRefresh'];
  private readonly onApplyBossSearch?: PageToolbarParams['onApplyBossSearch'];

  constructor(params: PageToolbarParams) {
    this.store = params.store;
    this.discoveryStore = params.discoveryStore;
    this.restoreController = params.restoreController;
    this.whitelistManager = params.whitelistManager;
    this.getAssessments = params.getAssessments;
    this.onActivateJob = params.onActivateJob;
    this.onManualRefresh = params.onManualRefresh;
    this.onApplyBossSearch = params.onApplyBossSearch;
  }

  public isDrawerOpen(): boolean {
    return this.drawerOpen;
  }

  public mount(doc: Document = document): HTMLElement {
    const existing = doc.getElementById(TOOLBAR_HOST_ID);
    if (existing) return existing;

    const buildInfo = getBuildInfo();
    const host = doc.createElement('div');
    host.id = TOOLBAR_HOST_ID;
    host.setAttribute('data-jobshield-ui', 'toolbar');
    const shadow = host.attachShadow({ mode: 'open' });

    const style = doc.createElement('style');
    style.textContent = TOOLBAR_CSS;
    shadow.appendChild(style);

    const drawer = doc.createElement('div');
    drawer.className = 'js-drawer-backdrop js-drawer-hidden';
    drawer.setAttribute('data-testid', 'inpage-drawer');
    this.drawerEl = drawer;

    const minimizeDrawer = () => {
      this.drawerOpen = false;
      this.wasAutoOpened = false;
      this.userMinimizedRoute = this.discoveryStore?.getSnapshot().route ?? '__current__';
      drawer.classList.add('js-drawer-hidden');
      this.syncBarFn?.();
    };

    const panelHandle = mountControlPanel(drawer, {
      store: this.store,
      restoreController: this.restoreController,
      whitelistManager: this.whitelistManager,
      initialTab: 'job-discovery',
      getAssessments: () => ({
        connected: true,
        items: this.getAssessments(),
        snapshot: this.discoveryStore?.getSnapshot()
      }),
      onActivateJob: this.onActivateJob,
      onManualRefresh: this.onManualRefresh,
      onApplyBossSearch: this.onApplyBossSearch,
      onMinimizeDrawer: minimizeDrawer
    });
    this.panelHandle = panelHandle;

    const bar = doc.createElement('div');
    bar.className = 'js-float-bar';

    const verSpan = doc.createElement('span');
    verSpan.className = 'js-toolbar-ver';
    verSpan.setAttribute('data-testid', 'toolbar-version-badge');
    verSpan.textContent = `v${buildInfo.productVersion}`;

    const statusBtn = doc.createElement('button');
    statusBtn.type = 'button';
    statusBtn.className = 'js-pill-btn';
    statusBtn.setAttribute('data-testid', 'toolbar-toggle-filter');

    const discoveryBtn = doc.createElement('button');
    discoveryBtn.type = 'button';
    discoveryBtn.className = 'js-pill-btn discovery-pill';
    discoveryBtn.setAttribute('data-testid', 'toolbar-open-discovery');

    const hiddenBtn = doc.createElement('button');
    hiddenBtn.type = 'button';
    hiddenBtn.className = 'js-pill-btn';
    hiddenBtn.setAttribute('data-testid', 'toolbar-open-hidden');

    const sortSelect = doc.createElement('select');
    sortSelect.className = 'js-sort-select';
    sortSelect.setAttribute('data-testid', 'toolbar-sort-select');
    const modes: SortMode[] = [
      'platform_default',
      'match_first',
      'salary_first',
      'quality_first',
      'low_risk_first'
    ];
    for (const m of modes) {
      const opt = doc.createElement('option');
      opt.value = m;
      opt.textContent = `排序：${formatSortModeLabel(m)}`;
      sortSelect.appendChild(opt);
    }

    const panelBtn = doc.createElement('button');
    panelBtn.type = 'button';
    panelBtn.className = 'js-pill-btn';
    panelBtn.setAttribute('data-testid', 'toolbar-toggle-drawer');

    const syncBarText = () => {
      const settings = this.store.getFilterSettings();
      const hiddenCount = this.restoreController.getActiveHiddenRecords().length;
      const { sortMode } = this.store.getDiscoveryState();
      const hasPrefs = hasConfiguredUserPreferences(this.store.getUserPreferences());
      const snap = this.discoveryStore?.getSnapshot();
      const totalJobs = snap ? snap.totalCount : this.getAssessments().length;
      const highMatch = snap ? snap.highMatchCount : 0;

      statusBtn.textContent = settings.enabled ? '🛡️ 拦截开启' : '⏸️ 拦截已暂停';
      discoveryBtn.textContent =
        highMatch > 0
          ? `🔍 发现 ${totalJobs} 岗 (★${highMatch})`
          : `🔍 发现中心 (${totalJobs})`;
      hiddenBtn.textContent = `已隐藏 ${hiddenCount} 条（恢复）`;
      sortSelect.value = sortMode;
      panelBtn.textContent = hasPrefs ? '偏好与设置' : '配置求职偏好';
      panelBtn.classList.toggle('needs-pref', !hasPrefs);
    };

    const openDrawerOnTab = async (
      tab: PanelTabId,
      opts?: { expandPreferences?: boolean; isAuto?: boolean }
    ) => {
      this.drawerOpen = true;
      this.wasAutoOpened = Boolean(opts?.isAuto);
      drawer.classList.remove('js-drawer-hidden');
      await panelHandle.switchTab(tab, { expandPreferences: opts?.expandPreferences });
      syncBarText();
    };

    const toggleDrawerToTab = async (
      tab?: PanelTabId,
      opts?: { expandPreferences?: boolean }
    ) => {
      if (tab && !this.drawerOpen) {
        await openDrawerOnTab(tab, opts);
      } else if (tab && this.drawerOpen) {
        this.wasAutoOpened = false;
        await panelHandle.switchTab(tab, opts);
      } else {
        this.wasAutoOpened = false;
        this.drawerOpen = !this.drawerOpen;
        drawer.classList.toggle('js-drawer-hidden', !this.drawerOpen);
        if (this.drawerOpen) {
          await panelHandle.refresh();
        }
      }
      syncBarText();
    };

    statusBtn.addEventListener('click', () => {
      const curr = this.store.getFilterSettings().enabled;
      void this.store.updateFilterSettings({ enabled: !curr }).catch(uiError);
    });

    discoveryBtn.addEventListener('click', () => {
      if (this.drawerOpen && panelHandle.getActiveTab() === 'job-discovery') {
        minimizeDrawer();
      } else {
        this.userMinimizedRoute = null;
        void openDrawerOnTab('job-discovery').catch(uiError);
      }
    });

    hiddenBtn.addEventListener('click', () => {
      void toggleDrawerToTab('hidden-records').catch(uiError);
    });

    sortSelect.addEventListener('change', () => {
      void this.store
        .updateDiscoveryState({ sortMode: sortSelect.value as SortMode })
        .catch(uiError);
    });

    panelBtn.addEventListener('click', () => {
      const hasPrefs = hasConfiguredUserPreferences(this.store.getUserPreferences());
      // 若此前是页面自动弹出的发现列表，用户首次点击“偏好与设置”时保持抽屉展开并定位到设置/偏好，不反直觉关闭抽屉
      if (this.drawerOpen && this.wasAutoOpened) {
        this.wasAutoOpened = false;
        const targetTab: PanelTabId = hasPrefs ? 'filter-settings' : 'job-discovery';
        void panelHandle
          .switchTab(targetTab, { expandPreferences: !hasPrefs })
          .catch(uiError);
        return;
      }
      if (!this.drawerOpen && !hasPrefs) {
        void openDrawerOnTab('job-discovery', { expandPreferences: true }).catch(uiError);
      } else {
        void toggleDrawerToTab().catch(uiError);
      }
    });

    bar.appendChild(verSpan);
    bar.appendChild(statusBtn);
    bar.appendChild(discoveryBtn);
    bar.appendChild(hiddenBtn);
    bar.appendChild(sortSelect);
    bar.appendChild(panelBtn);

    shadow.appendChild(drawer);
    shadow.appendChild(bar);

    (doc.body ?? doc.documentElement).appendChild(host);
    this.hostEl = host;

    this.syncBarFn = syncBarText;
    syncBarText();

    this.unsubscribeStore = this.store.subscribe(() => {
      syncBarText();
    });

    if (this.discoveryStore) {
      const handleDiscoverySnapshot = (snap: DiscoveryPageSnapshot) => {
        syncBarText();
        const settingsEnabled = this.store.getFilterSettings().enabled;
        // 当页面自动识别出真实可见岗位时，右侧岗位发现中心自动展开渲染结果，无需任何额外点击！
        if (
          settingsEnabled &&
          !this.drawerOpen &&
          snap.totalCount > 0 &&
          (snap.lifecycle === 'ready' || snap.lifecycle === 'partial') &&
          this.userMinimizedRoute !== snap.route
        ) {
          this.drawerOpen = true;
          this.wasAutoOpened = true;
          this.drawerEl?.classList.remove('js-drawer-hidden');
        }
        if (this.drawerOpen && this.panelHandle) {
          void this.panelHandle.refresh().catch(uiError);
        }
      };

      this.unsubscribeDiscovery = this.discoveryStore.subscribe(handleDiscoverySnapshot);
      handleDiscoverySnapshot(this.discoveryStore.getSnapshot());
    }

    return host;
  }

  public async refresh(): Promise<void> {
    this.syncBarFn?.();
    if (this.drawerOpen && this.panelHandle) {
      await this.panelHandle.refresh();
    }
  }

  public unmount(): void {
    this.unsubscribeDiscovery?.();
    this.unsubscribeDiscovery = null;
    this.unsubscribeStore?.();
    this.unsubscribeStore = null;
    this.panelHandle?.unmount();
    this.panelHandle = null;
    this.drawerEl = null;
    this.hostEl?.remove();
    this.hostEl = null;
    this.syncBarFn = null;
    this.drawerOpen = false;
    this.wasAutoOpened = false;
  }
}
