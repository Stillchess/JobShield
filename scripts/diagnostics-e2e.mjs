import p from 'puppeteer-core';
import {resolve,join} from 'node:path';
import {mkdtemp,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
const dir=await mkdtemp(join(tmpdir(),'jobshield-diagnostic-'));
const server=createServer((req,res)=>{res.writeHead(200,{'Content-Type':'text/html'});res.end('<html data-jobshield-testbench><body><div class="chat-conversation"></div></body>')});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const b=await p.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:!process.env.JOBSHIELD_INSPECT,pipe:true,enableExtensions:true});
try{
 const {cp,writeFile}=await import('node:fs/promises');
 const srcManifest=JSON.parse(await readFile(resolve('manifest.json'),'utf8'));
 const distManifest=JSON.parse(await readFile(resolve('dist/manifest.json'),'utf8'));
 const buildReport=JSON.parse(await readFile(resolve('dist/build-report.json'),'utf8'));
 assert.equal(srcManifest.version,distManifest.version);
 assert.equal(distManifest.version,buildReport.manifestVersion);
 assert.equal(buildReport.productVersion,buildReport.manifestVersion);
 const root=join(dir,'test-extension');await cp(resolve('dist'),root,{recursive:true});
 const path=join(root,'manifest.json');
 const manifest=JSON.parse(await readFile(path,'utf8'));
 // Restrict only the disposable test copy to the loopback fixture.
 manifest.content_scripts[0].matches=manifest.host_permissions=['http://127.0.0.1/*'];
 await writeFile(path,JSON.stringify(manifest));
 const id=await b.installExtension(root);
 const worker=await b.waitForTarget(t=>t.type()==='service_worker'&&t.url().includes(id),{timeout:5000});
 if(process.env.JOBSHIELD_INSPECT){
   const inspectPage=await b.newPage();
   await inspectPage.goto('chrome://extensions/');
   const toggle=await inspectPage.waitForSelector('pierce/#devMode',{timeout:4000});
   if(!await toggle.evaluate(el=>el.checked))await toggle.click();
   const target=await inspectPage.waitForSelector('pierce/extensions-item',{timeout:4000});
   const link=await target.evaluateHandle(el=>Array.from(el.shadowRoot.querySelectorAll('a,button')).find(a=>/service worker/i.test(a.textContent)));
   if(link.asElement()){await link.asElement().click();await new Promise(r=>setTimeout(r,1100));console.log('worker inspection',b.targets().filter(t=>t.url().startsWith('devtools:')).map(t=>t.type()))}
   else console.log('worker link unavailable',await target.evaluate(el=>el.shadowRoot.innerText.slice(-240)));
 }
 const session=await worker.createCDPSession();
 await session.send('Runtime.enable');
 const inspect=async()=> (await session.send('Runtime.evaluate',{expression:'chrome.storage.local.get("jobshieldDiagnosticsV1").then(x=>x.jobshieldDiagnosticsV1)',awaitPromise:true,returnByValue:true})).result.value;
 const page=await b.newPage();
 const errs=[];page.on('pageerror',err=>errs.push(err.message));
 await page.goto('http://127.0.0.1:'+server.address().port+'/');
 const host='#jobshield-floating-toolbar-host';
 await page.waitForSelector(host,{timeout:4000});
 await page.evaluate(()=>{location.hash='private-test-string'});
 const popup=await b.newPage();
 await popup.goto('chrome-extension://'+id+'/'+manifest.action.default_popup);
 await popup.waitForSelector('[data-testid="version-info-card"]',{timeout:4000});
 const runtimeLoadedVer=await popup.evaluate(()=>chrome.runtime.getManifest().version);
 const uiVersionText=await popup.$eval('[data-testid="version-info-card"]',el=>el.textContent||'');
 console.log('chrome loaded version:',runtimeLoadedVer,'| UI:',uiVersionText.replace(/\s+/g,' ').trim());
 assert.equal(runtimeLoadedVer,srcManifest.version);
 assert(uiVersionText.includes('JobShield 版本：'+buildReport.productVersion));
 assert(uiVersionText.includes('Manifest 版本：'+buildReport.manifestVersion));
 assert(uiVersionText.includes('Build ID：'+buildReport.gitCommit));
 assert(uiVersionText.includes('Build Time：'+buildReport.buildTimestamp));
 const client=await popup.createCDPSession();
 await client.send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:dir});
 await popup.click('summary');
 await popup.waitForFunction(()=>document.querySelector('pre')?.textContent.includes('route'),{timeout:3500});
 const rows=await inspect();
 console.log('worker',rows.map(r=>r.module+'/'+r.event));
 assert(rows.some(r=>r.module==='worker'));
 assert(rows.some(r=>r.phase==='onMessage'));
 await popup.click('details button:nth-of-type(2)');
 let content;
 for(let i=0;i<30&&!content;i++){
 await new Promise(r=>setTimeout(r,100));
 content=await readFile(join(dir,'JobShield-diagnostics.json'),'utf8').catch(()=>null);
 }
 const exported=JSON.parse(content);
 assert(exported.records.length>0);assert(!content.includes('private-test-string'));
 assert.equal(exported.productVersion,buildReport.productVersion);
 assert.equal(exported.manifestVersion,buildReport.manifestVersion);
 assert.equal(exported.gitCommit,buildReport.gitCommit);
 assert.equal(exported.buildTimestamp,buildReport.buildTimestamp);
 for(const rec of exported.records){
   for(const field of ['productVersion','manifestVersion','buildTimestamp','gitCommit','module','eventType','lifecycleState','errorName','errorSummary','callStage','contextInvalidated']){
     assert(field in rec, 'missing diagnostic field: '+field);
   }
 }
 console.log('diagnostic json verified:',{productVersion:exported.productVersion,manifestVersion:exported.manifestVersion,gitCommit:exported.gitCommit,buildTimestamp:exported.buildTimestamp,recordCount:exported.records.length});
 await popup.click('details button:nth-of-type(3)');
 await popup.waitForFunction(()=>document.querySelector('pre').textContent==='暂无记录',{timeout:3000});
 assert.equal((await inspect()).length,0);
 console.log('export and clear OK');
 await session.send('Runtime.evaluate',{expression:'setTimeout(()=>chrome.runtime.reload(),100)'});
 await new Promise(r=>setTimeout(r,1300));
 await page.evaluate(()=>document.body.append(document.createElement('article')));
 await page.waitForSelector(host,{hidden:true,timeout:4000});
 assert.deepEqual(errs,[]);
 console.log('old content stopped after reload');
}finally{server.close();await b.close()}
