import type { JobDiscoveryAssessment, SortMode } from '../../types/discovery';
import { LocalStore } from '../../core/storage/local-store';
import { formatSortModeLabel } from '../../features/discovery/job-ranking';
import { RestoreController } from '../../features/filtering/restore-controller';
import { WhitelistManager } from '../../features/filtering/whitelist';
import { mountControlPanel, type PanelTabId } from '../panel/panel-app';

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
  bottom: 18px;
  z-index: 2147483640;
  background: #0f172a;
  color: #f8fafc;
  border-radius: 999px;
  padding: 6px 12px;
  box-shadow: 0 6px 20px rgba(15, 23, 42, 0.25);
  display: flex;
  align-items: center;
  gap: 8px;
}

.js-pill-btn {
  appearance: none;
  border: 1px solid rgba(255, 255, 255, 0.2);
  background: rgba(255, 255, 255, 0.1);
  color: #f8fafc;
  border-radius: 999px;
  padding: 3px 9px;
  font-size: 11.5px;
  cursor: pointer;
}

.js-pill-btn:hover {
  background: rgba(255, 255, 255, 0.2);
}

.js-sort-select {
  background: #1e293b;
  color: #f8fafc;
  border: 1px solid rgba(255, 255, 255, 0.22);
  border-radius: 6px;
  padding: 2px 6px;
  font-size: 11.5px;
}

.js-drawer-backdrop {
  position: fixed;
  right: 16px;
  bottom: 60px;
  width: 560px;
  max-width: calc(100vw - 32px);
  max-height: 78vh;
  overflow-y: auto;
  z-index: 2147483641;
  background: #f8fafc;
  border: 1px solid #cbd5e1;
  border-radius: 12px;
  box-shadow: 0 16px 40px rgba(15, 23, 42, 0.28);
}

.js-drawer-hidden {
  display: none !important;
}
`;

/**
 * 页面右下角轻量 Shadow DOM 悬浮快捷栏与内嵌控制抽屉：
 * 让用户在当前招聘页面随时查看已隐藏数量、一键打开恢复入口或切换本地岗位排序
 */
export class PageToolbar {
  private hostEl: HTMLElement | null = null;
  private drawerOpen = false;
  private syncBarFn: (() => void) | null = null;
  private refreshPanelFn: (() => Promise<void>) | null = null;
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
    panelBtn.textContent = '控制面板';

    const syncBarText = () => {
      const settings = this.store.getFilterSettings();
      const hiddenCount = this.restoreController.getActiveHiddenRecords().length;
      const { sortMode } = this.store.getDiscoveryState();

      statusBtn.textContent = settings.enabled ? '🛡️ 拦截开启' : '⏸️ 拦截已暂停';
      hiddenBtn.textContent = `已隐藏 ${hiddenCount} 条（恢复）`;
      sortSelect.value = sortMode;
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
      void this.store.updateFilterSettings({ enabled: !curr });
    });

    hiddenBtn.addEventListener('click', () => {
      void toggleDrawerToTab('hidden-records');
    });

    sortSelect.addEventListener('change', () => {
      void this.store.updateDiscoveryState({ sortMode: sortSelect.value as SortMode });
    });

    panelBtn.addEventListener('click', () => {
      void toggleDrawerToTab();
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
    this.refreshPanelFn = panelHandle.refresh;
    syncBarText();
    this.store.subscribe(() => {
      syncBarText();
    });

    return host;
  }

  public async refresh(): Promise<void> {
    this.syncBarFn?.();
    if (this.drawerOpen && this.refreshPanelFn) {
      await this.refreshPanelFn();
    }
  }

  public unmount(): void {
    this.hostEl?.remove();
    this.hostEl = null;
    this.syncBarFn = null;
    this.refreshPanelFn = null;
  }
}
