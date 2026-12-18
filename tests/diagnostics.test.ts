import {it,expect,vi,afterEach} from 'vitest';
import {JobShieldRuntime} from '../src/content';
import {LocalStore} from '../src/core/storage/local-store';
import {recent,record,report,failed,diagnosticRows,LIMIT,invalidated} from '../src/core/diagnostics';
import {renderFilterSettingsTab} from '../src/ui/panel/tab-filter-settings';

afterEach(()=>{vi.unstubAllGlobals();document.body.innerHTML='';vi.restoreAllMocks()});
const error=new Error('Extension context invalidated.');
it('handles throwing onMessage getter after startup and cleans up',async()=>{
 const rt=new JobShieldRuntime({observeMutations:false});
 vi.stubGlobal('chrome',{runtime:{get onMessage(){throw error}}});
 await rt.start();
 expect(document.querySelector('#jobshield-floating-toolbar-host')).toBeNull();
 expect(recent().some(e=>e.phase==='onMessage'&&e.invalidated)).toBe(true);
});
it('stopping during hydration cannot mount late',async()=>{
 const store=new LocalStore({backend:'memory'});
 const original=store.getSnapshot();
 let finish!:()=>void;
 vi.spyOn(store,'hydrate').mockImplementation(()=>new Promise(resolve=>{finish=()=>resolve(original)}));
 const rt=new JobShieldRuntime({store});
 const start=rt.start();rt.stop();finish();await start;
 expect(document.querySelector('#jobshield-floating-toolbar-host')).toBeNull();
});
it('deduplicates registration and disconnects even when removal throws',async()=>{
 const addListener=vi.fn(),removeListener=vi.fn(()=>{throw error});
 vi.stubGlobal('chrome',{runtime:{id:'test',onMessage:{addListener,removeListener},sendMessage:()=>Promise.reject(error)}});
 document.body.innerHTML='<div class="chat-conversation"></div>';
 const rt=new JobShieldRuntime();
 const spy=vi.spyOn(MutationObserver.prototype,'disconnect');
 await Promise.all([rt.start(),rt.start()]);
 expect(addListener).toHaveBeenCalledTimes(1);
 window.dispatchEvent(new Event('pagehide'));rt.stop();
 expect(removeListener).toHaveBeenCalledTimes(1);
 expect(spy).toHaveBeenCalled();
 expect(document.querySelector('#jobshield-floating-toolbar-host')).toBeNull();
});
it('aborts readiness observation immediately',async()=>{
 const spy=vi.spyOn(MutationObserver.prototype,'disconnect');
 const rt=new JobShieldRuntime({mountToolbar:false});
 const start=rt.start();await Promise.resolve();rt.stop();
 expect(spy).toHaveBeenCalled();await start;
});
it('ordinary rejection does not terminate the runtime or leak its text',async()=>{
 const rt=new JobShieldRuntime({observeMutations:false});await rt.start();
 const reason=new Error('sensitive-text');reason.name='sensitive-name';
 window.dispatchEvent(Object.assign(new Event('unhandledrejection'),{reason}));
 expect(recent().at(-1)).toMatchObject({event:'rejection',invalidated:false});
 expect(invalidated(new Error('extension business error'))).toBe(false);
 expect(document.querySelector('#jobshield-floating-toolbar-host')).toBeTruthy();
 expect(JSON.stringify(report(recent()))).not.toContain('sensitive');
 rt.stop();
});
it('bounds and filters JSON report',()=>{
 for(let i=0;i<400;i++)record('worker','start','init');
 expect(recent()).toHaveLength(LIMIT);
 const json=JSON.stringify(report([...recent(),{...recent()[0],text:'private'}]));
 const parsed=JSON.parse(json);
 expect(parsed.records).toHaveLength(LIMIT);
 expect(json.length).toBeLessThan(65536);expect(json).not.toContain('private');
 expect(parsed.productVersion).toBe('1.0.2');
 expect(parsed.manifestVersion).toBe('1.0.2');
 expect(parsed.extensionVersion).toBe('1.0.2');
 expect(parsed.scriptVersion).toBe('1.0.2');
 const sample=parsed.records.at(-1);
 expect(sample).toEqual(expect.objectContaining({
   productVersion:'1.0.2',
   manifestVersion:'1.0.2',
   buildTimestamp:'unknown',
   gitCommit:'unknown',
   scriptContext:'content',
   module:'worker',
   eventType:'start',
   callStage:'init',
   lifecycleState:'starting',
   errorName:'',
   errorSummary:'',
   contextInvalidated:false
 }));
});
it('stops calling chrome.runtime.sendMessage once context is invalidated and degrades diagnosticRows safely',async()=>{
 const sendMessage=vi.fn(()=>Promise.resolve({rows:[]}));
 vi.stubGlobal('chrome',{runtime:{id:'test-ext',sendMessage}});
 record('content','start','init');
 expect(sendMessage).toHaveBeenCalledTimes(1);
 // Context invalidation trips circuit breaker: must NOT assume final log can be sent via sendMessage
 failed('runtime','onMessage',error);
 expect(sendMessage).toHaveBeenCalledTimes(1);
 record('content','stop','dispose');
 expect(sendMessage).toHaveBeenCalledTimes(1);
 const fallbackRows=await diagnosticRows();
 expect(fallbackRows.length).toBeGreaterThan(0);
 expect(sendMessage).toHaveBeenCalledTimes(1);
});
it('renders explicit version and build verification fields in settings UI without faking missing build metadata',()=>{
 const store=new LocalStore({backend:'memory'});
 const container=document.createElement('div');
 renderFilterSettingsTab(container,store);
 const card=container.querySelector('[data-testid="version-info-card"]');
 expect(card).not.toBeNull();
 expect(card?.textContent).toContain('JobShield 版本：1.0.2');
 expect(card?.textContent).toContain('Manifest 版本：1.0.2');
 expect(card?.textContent).toContain('Build ID：unknown');
 expect(card?.textContent).toContain('Build Time：unknown');
});
