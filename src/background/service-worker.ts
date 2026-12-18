import {failed,installDiagnostics,LOG_KEY,record,watchErrors} from '../core/diagnostics';
import type { HiddenRecord } from '../types/state';
import { createDefaultFilterSettings } from '../features/filtering/filter-settings';
import { createEmptyUserPreferences } from '../core/storage/local-store';

async function refreshBadge(init=false) {
  const existing=await chrome.storage.local.get(['filterSettings','hiddenRecords','whitelist','userPreferences','discoveryState']);
  if(init){
    const patch: Record<string,unknown>={};
    if(!existing.filterSettings)patch.filterSettings=createDefaultFilterSettings();
    if(!existing.userPreferences)patch.userPreferences=createEmptyUserPreferences();
    if(!existing.discoveryState)patch.discoveryState={sortMode:'platform_default'};
    for(const key of ['hiddenRecords','whitelist'])if(!Array.isArray(existing[key]))patch[key]=[];
    if(Object.keys(patch).length)await chrome.storage.local.set(patch);
  }
  const enabled=existing.filterSettings?.enabled??true;
  const count=Array.isArray(existing.hiddenRecords)?existing.hiddenRecords.filter((r:HiddenRecord)=>!r.manuallyRestored&&!r.whitelisted).length:0;
  await Promise.all([
    chrome.action.setBadgeText({text:enabled?(count?String(count):''):'OFF'}),
    chrome.action.setBadgeBackgroundColor({color:enabled?'#dc2626':'#64748b'})
  ]);
}
try {
  installDiagnostics();
  watchErrors(self,'worker',()=>{});
  record('worker','start','init');
  const refresh=(init=false)=>void refreshBadge(init).catch(e=>failed('worker','action',e));
  chrome.runtime.onInstalled.addListener(()=>{record('worker','installed','init');refresh(true)});
  chrome.runtime.onStartup.addListener(()=>{record('worker','startup','init');refresh()});
  chrome.storage.onChanged.addListener((changes,area)=>{
    if(area==='local'&&Object.keys(changes).some(k=>k!==LOG_KEY))refresh();
  });
} catch(err){failed('worker','init',err)}
