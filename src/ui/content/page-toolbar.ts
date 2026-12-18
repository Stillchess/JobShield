import {uiError} from '../../core/diagnostics';
import type { JobDiscoveryAssessment, SortMode } from '../../types/discovery';
import { LocalStore } from '../../core/storage/local-store';
import { formatSortModeLabel } from '../../features/discovery/job-ranking';
import { hasConfiguredUserPreferences } from '../../features/discovery/preference-model';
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
  right: 16px;
  bottom: 16px;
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

/* 紧凑侧浮窗（宽度由 560px 收敛至 392px，避免遮挡 BOSS 右侧职位详情与立即沟通按钮） */
.js-drawer-backdrop {
  position: fixed;
  right: 16px;
  bottom: 54px;
  width: 392px;
  max-width: calc(100vw - 28px);
  max-height: min(620px, 72vh);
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

/**
 * 页面右下角轻量 Shadow DOM 悬浮胶囊与紧凑辅助设置抽屉：
 * - 日常岗位发现直接在 BOSS 卡片上轻量呈现，无需打开大型控制面板
 * - 严格管理 store.subscribe 与子面板生命周期，unmount 时彻底释放
 */
export class PageToolbar {
  private hostEl: HTMLElement | null = null;
  private drawerOpen = false;
  private syncBarFn: (() => void) | null = null;
  private panelHandle: ControlPanelHandle | null = null;
  private unsubscribeStore: (() => void) | null = null;
  private readonly store: LocalStore;
  private readonly restoreController: RestoreController;
  private readonly whitelistManager: WhitelistManager;
  private readonly getAssessments: () => JobDiscoveryAssessment[];

  constructor(params: {
    store: LocalStore;
    restoreController: RestoreController;
    whitelistManager: WhitelistManager;
    getAssessments: () => JobDiscoveryAssessment[];
  }) {
    this.store = params.store;
    this.restoreController = params.restoreController;
    this.whitelistManager = params.whitelistManager;
    this.getAssessments = params.getAssessments;
  }

  public mount(doc: Document = document): HTMLElement {
    const existing = doc.getElementById(TOOLBAR_HOST_ID);
    if (existing) return existing;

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

    const panelHandle = mountControlPanel(drawer, {
      store: this.store,
      restoreController: this.restoreController,
      whitelistManager: this.whitelistManager,
      getAssessments: () => ({
        connected: true,
        items: this.getAssessments()
      })
    });
    this.panelHandle = panelHandle;

    const bar = doc.createElement('div');
    bar.className = 'js-float-bar';

    const statusBtn = doc.createElement('button');
    statusBtn.type = 'button';
    statusBtn.className = 'js-pill-btn';
    statusBtn.setAttribute('data-testid', 'toolbar-toggle-filter');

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

      statusBtn.textContent = settings.enabled ? '🛡️ 拦截开启' : '⏸️ 拦截已暂停';
      hiddenBtn.textContent = `已隐藏 ${hiddenCount} 条（恢复）`;
      sortSelect.value = sortMode;
      panelBtn.textContent = hasPrefs ? '偏好与设置' : '配置求职偏好';
      panelBtn.classList.toggle('needs-pref', !hasPrefs);
    };

    const toggleDrawerToTab = async (tab?: PanelTabId) => {
      if (tab && !this.drawerOpen) {
        this.drawerOpen = true;
        drawer.classList.remove('js-drawer-hidden');
        await panelHandle.switchTab(tab);
      } else if (tab && this.drawerOpen) {
        await panelHandle.switchTab(tab);
      } else {
        this.drawerOpen = !this.drawerOpen;
        drawer.classList.toggle('js-drawer-hidden', !this.drawerOpen);
        if (this.drawerOpen) {
          await panelHandle.refresh();
        }
      }
    };

    statusBtn.addEventListener('click', () => {
      const curr = this.store.getFilterSettings().enabled;
      void this.store.updateFilterSettings({ enabled: !curr }).catch(uiError);
    });

    hiddenBtn.addEventListener('click', () => {
      void toggleDrawerToTab('hidden-records').catch(uiError);
    });

    sortSelect.addEventListener('change', () => {
      void this.store.updateDiscoveryState({ sortMode: sortSelect.value as SortMode }).catch(uiError);
    });

    panelBtn.addEventListener('click', () => {
      const hasPrefs = hasConfiguredUserPreferences(this.store.getUserPreferences());
      if (!this.drawerOpen && !hasPrefs) {
        void toggleDrawerToTab('job-discovery').catch(uiError);
      } else {
        void toggleDrawerToTab().catch(uiError);
      }
    });

    bar.appendChild(statusBtn);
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

    return host;
  }

  public async refresh(): Promise<void> {
    this.syncBarFn?.();
    if (this.drawerOpen && this.panelHandle) {
      await this.panelHandle.refresh();
    }
  }

  public unmount(): void {
    this.unsubscribeStore?.();
    this.unsubscribeStore = null;
    this.panelHandle?.unmount();
    this.panelHandle = null;
    this.hostEl?.remove();
    this.hostEl = null;
    this.syncBarFn = null;
    this.drawerOpen = false;
  }
}
