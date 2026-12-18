import { getBuildInfo } from '../../core/build-info';
import {diagnosticRows,report,failed,record,watchErrors,uiError} from '../../core/diagnostics';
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
  let revision = 0;

  rootContainer.innerHTML = '';

  const styleEl = doc.createElement('style');
  styleEl.textContent = PANEL_SHARED_CSS;
  rootContainer.appendChild(styleEl);

  const shell = doc.createElement('div');
  shell.className = 'js-panel-shell';

  const buildInfo = getBuildInfo();
  const header = doc.createElement('header');
  header.className = 'js-panel-header';
  header.innerHTML = `
    <div>
      <div class="js-brand">🛡️ JobShield 求职安全卫士 <span style="font-size:11px;font-weight:500;opacity:0.86;" data-testid="header-version-badge">v${buildInfo.productVersion}</span></div>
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
        void switchTab(def.id).catch(uiError);
      });
      tabsBar.appendChild(btn);
    }
  };

  const renderActiveBody = async () => {
    if (unmounted) return;
    const version=++revision;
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
      if (unmounted || revision!==version || activeTab !== 'job-discovery') return;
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
    refresh: renderActiveBody,
    unmount
  };
}

async function queryActiveTabAssessments(): Promise<{
  connected: boolean;
  items: JobDiscoveryAssessment[];
}> {
  const offline={connected:false,items:[]};
  let phase:'query'|'sendMessage'='query';
  try {
    const [tab]=await chrome.tabs.query({active:true,currentWindow:true});
    if(!tab?.id||!tab.url||!/(^|\.)zhipin\.com$/.test(new URL(tab.url).hostname))return offline;
    phase='sendMessage';
    const res=await chrome.tabs.sendMessage(tab.id,{type:'JOBSHIELD_QUERY_PAGE_ASSESSMENTS'});
    return res?.ok?{connected:true,items:Array.isArray(res.items)?res.items:[]}:offline;
  }catch(err){failed('runtime',phase,err);return offline}
}

function diagnosticsView(doc:Document){
  const info=getBuildInfo();
  const box=doc.createElement('details');
  box.style.cssText='padding:10px;background:white;font:13px system-ui';
  box.innerHTML=`<summary>本地诊断 · v${info.productVersion} (${info.gitCommit}) · 最近 160 条</summary><p>只记录事件类型和阶段。导出不含页面正文。</p><button>刷新记录</button> <button>导出 JSON</button> <button>清空记录</button><pre style="white-space:pre-wrap;max-height:200px;overflow:auto"></pre>`;
  const output=box.querySelector('pre')!;
  let generation=0;
  const load=async(index:number)=>{
    const token=++generation;
    try {
      const data=report(await diagnosticRows(index===2));
      if(token!==generation||!box.isConnected)return;
      output.textContent=data.records.slice().reverse().map(r=>
        [new Date(r.time).toLocaleString(),`v${r.productVersion}`,r.route,r.module,r.eventType,r.callStage,r.lifecycleState,r.errorSummary].filter(Boolean).join(' ')
      ).join('\n')||'暂无记录';
      if(index===1){
        const a=doc.createElement('a');
        a.href=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
        a.download='JobShield-diagnostics.json';
        a.click();
        setTimeout(()=>URL.revokeObjectURL(a.href),30000);
      }
    }catch(err){output.textContent='诊断存储不可用，请重新打开扩展。';uiError(err)}
  };
  box.ontoggle=()=>{if(box.open)void load(0)};
  box.querySelectorAll('button').forEach((b,i)=>b.onclick=()=>void load(i));
  return box;
}

async function popup(root:HTMLElement){
  let closed=false;
  let handle:ControlPanelHandle|undefined;
  let store:LocalStore|undefined;
  function close(){
    if(closed)return;
    closed=true;
    detach();
    handle?.unmount();
    store?.dispose();
    record('panel','stop','pagehide');
  }
  const detach=watchErrors(window,'panel',close);
  window.addEventListener('pagehide',close,{once:true});
  record('panel','start','init');
  root.before(diagnosticsView(document));
  store=new LocalStore();
  let message:string|undefined;
  try{await store.hydrate()}catch(err){failed('storage','hydrate',err);message='读取失败，请查看本地诊断'}
  if(closed)return;
  const whitelistManager=new WhitelistManager(store);
  handle=mountControlPanel(root,{store,whitelistManager,
    restoreController:new RestoreController(store,new HideController(),whitelistManager),
    getAssessments:queryActiveTabAssessments,hydrateErrorMessage:message});
}
if(typeof document!=='undefined'&&location.protocol==='chrome-extension:'){
  const root=document.getElementById('jobshield-panel-app');
  if(root)void popup(root).catch(uiError);
}
