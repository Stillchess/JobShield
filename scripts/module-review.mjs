import puppeteer from 'puppeteer-core';
import {resolve} from 'node:path';
import {writeFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {readFileSync} from 'node:fs';
const results=[];
const log=(name,ok,detail='')=>results.push([name,ok?'通过':'待查',JSON.stringify(detail)]);
const manifest=JSON.parse(readFileSync('dist/manifest.json'));
let data={},changes,install,badge;
const chrome={action:{setBadgeText:o=>badge=o.text,setBadgeBackgroundColor:()=>{}},runtime:{onInstalled:{addListener:f=>install=f}},storage:{local:{get:(_,f)=>f({...data}),set:p=>Object.assign(data,p)},onChanged:{addListener:f=>changes=f}}};
runInNewContext(readFileSync('dist/service-worker.js','utf8'),{chrome});
install();
log('后台初装',Object.keys(data).length===5,Object.keys(data));
data.hiddenRecords=[{}, {manuallyRestored:true},{whitelisted:true}];
changes({},'local');log('角标排除白名单和恢复记录',badge==='1',badge);
data.filterSettings.enabled=false;changes({},'local');log('暂停角标',badge==='OFF',badge);
install();log('升级保留设置',!data.filterSettings.enabled);
const b=await puppeteer.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,enableExtensions:true,pipe:true});
try{
let ext;
try{ext=await b.installExtension(resolve('dist'));log('Chrome加载扩展',!!ext)}catch(e){log('Chrome加载扩展',false,e.message)}
const page=await b.newPage();
page.on('pageerror',e=>log('页面异常',false,e.message));
let html='<html data-jobshield-testbench><body><ul class="rec-job-list">';
for(const [i,title,salary,city,desc] of [[1,'桌面运维','5-6K','泉州','维护网络设备'],[2,'前端开发','15-20K·13薪','厦门','负责前端页面开发和性能优化并和产品团队紧密协作'],[3,'运维','30-40K','泉州','入职先交500元押金'],[4,'仓管','6-8K','泉州','必须缴纳保证金500元'],[5,'运维实习','200-300元/天','泉州','在校实习'],[6,'兼职','20-30元/时','泉州','兼职小时工'],[7,'销售','1-2万','福州','加微信私聊']]){
html+='<li id="c'+i+'" class="card-area" data-job-id="jobabc'+i+'" data-recruiter-id="bossabc'+i+'"><a class="job-name" href="/job_detail/jobabc'+i+'.html">'+title+'</a><span class="job-salary">'+salary+'</span><span class="company-location">'+city+'</span><span class="company-name">示例科技</span><ul class="tag-list"><li>1-3年</li><li>本科</li><li>网络</li></ul><div class="job-desc">'+desc+'</div></li>'
}
html+='</ul><div class="chat-conversation" data-recruiter-id="boss900"><div class="message-item" data-message-id="message900"><div class="text">入职前必须缴纳押金500元</div></div><div class="message-item item-myself"><div class="text">缴纳押金500元</div></div></div></body></html>';
async function mount(p){
await p.setRequestInterception(true);
p.on('request',r=>r.isNavigationRequest()?r.respond({status:200,contentType:'text/html; charset=utf-8',body:html}):r.abort());
await p.goto('https://www.zhipin.com/web/geek/jobs',{waitUntil:'domcontentloaded'});
if(!ext)await p.addScriptTag({path:'dist/content.js'});
await p.waitForSelector('#jobshield-floating-toolbar-host',{timeout:3500});
}
await mount(page);
if(ext){
try{
const popup=await b.newPage();
await popup.goto('chrome-extension://'+ext+'/'+manifest.action.default_popup);
await popup.waitForSelector('[data-testid=toggle-master-enabled]',{timeout:3000});
log('独立弹窗启动',true);
const info=await popup.evaluate(async()=>[Object.keys(await chrome.storage.local.get(null)),await chrome.action.getBadgeText({})]);
log('实际存储与角标',info[0].length>=5&&info[1]==='3',info);
await popup.click('[data-testid=toggle-master-enabled]');
await new Promise(r=>setTimeout(r,400));
log('跨页暂停',await page.evaluate(()=>!document.querySelector('[data-jobshield-action=BLOCK]')));
await popup.click('[data-testid=toggle-master-enabled]');
await new Promise(r=>setTimeout(r,400));
log('跨页恢复',await page.evaluate(()=>!!document.querySelector('[data-jobshield-action=BLOCK]')));
await popup.close();
}catch(e){log('弹窗',false,e.message)}
}
const rows=await page.evaluate(async()=>{
const results=[],check=(name,ok,detail='')=>results.push([name,ok?'通过':'待查',JSON.stringify(detail)]);
const wait=(ms=120)=>new Promise(r=>setTimeout(r,ms));
await wait(450);
const bar=document.querySelector('#jobshield-floating-toolbar-host').shadowRoot;
const get=id=>bar.querySelector('[data-testid="'+id+'"]'),all=prefix=>Array.from(bar.querySelectorAll('[data-testid^="'+prefix+'"]')).map(n=>n.dataset.testid);
const click=async id=>{const btn=get(id);if(!btn)throw Error(id+' 未显示');btn.click();await wait()};
const blocked=()=>document.querySelectorAll('[data-jobshield-action=BLOCK]').length;
check('岗位及聊天初次拦截',blocked()===3,blocked());
check('排除本人消息',!document.querySelector('.item-myself [data-jobshield-host]'));
bar.querySelectorAll('.js-pill-btn')[2].click();await wait();
const tabs=all('nav-tab-');check('三个面板',tabs.length===3,tabs);
const step=async(name,fn)=>{try{await fn()}catch(e){check(name,false,e.message)}};
await step('策略',async()=>{
await click(tabs[0]);
for(const id of [...all('category-'),...all('policy-'),'toggle-master-enabled',...all('toggle-rule-')]){
await step(id,async()=>{
const read=()=>get(id).matches('input')?get(id).checked:get(id).innerText;
const before=read();await click(id);const after=read(),n=blocked();await click(id);check(id,before!==after&&before===read(),[after,n,blocked()]);
});
}
});
await step('偏好',async()=>{
await click(tabs[2]);
const form=()=>get('preference-form');
const fields=()=>[...form().querySelectorAll('input,select')];
check('偏好表单字段',!!fields().length,fields().map(e=>e.name));
const set=async(min,max)=>{
for(const e of fields()){
if(e.type==='number')e.value=e.name.startsWith('weight_')?1.5:e.name.includes('Min')?min:max;
if(e.type==='text')e.value=e.name==='expectedCities'?'泉州，厦门':e.name==='targetRoles'?'运维,技术支持':e.name.toLowerCase().includes('excl')?'销售':'网络';
if(e.tagName==='SELECT'&&e.options.length>1)e.selectedIndex=1;
if(e.type==='checkbox')e.checked=true;
}
form().requestSubmit();await wait(350)
};
await set(6,12);
check('保存后表单',form().checkValidity()&&fields().filter(e=>e.type==='checkbox').every(e=>e.checked),fields().map(e=>[e.name,e.value]));
await click(tabs[0]);await click(tabs[2]);
check('偏好切页保留',get('pref-salary-min').value==='6'&&get('pref-roles').value.includes('运维'),fields().map(e=>e.value));
check('评估数与卡片数',get('discovery-count-value')?.textContent==='7',get('discovery-count-value')?.textContent);
for(const id of all('sort-mode-')){
await click(id);
const mode=id.slice(10),order=[...document.querySelectorAll('.card-area')].sort((a,b)=>a.getBoundingClientRect().top-b.getBoundingClientRect().top).map(e=>e.id);
check(id,bar.querySelector('select:not([name])').value===mode&&(mode==='platform_default'?order.join()==='c1,c2,c3,c4,c5,c6,c7':order.slice(-2).every(e=>['c3','c4'].includes(e))),order);
}
await click('sort-mode-platform_default');
await set(18,6);await click(tabs[0]);await click(tabs[2]);
check('拒绝薪资下限高于上限',Number(get('pref-salary-min').value)<=Number(get('pref-salary-max').value),[get('pref-salary-min').value,get('pref-salary-max').value]);
await click('reset-preferences-btn');check('偏好重置',!get('pref-roles').value&&!get('pref-salary-min').value);
get('pref-roles').focus();get('pref-roles').value='尚未提交的内容';get('pref-roles').dispatchEvent(new Event('input',{bubbles:true}));await wait(300);check('静置保留草稿',get('pref-roles').value==='尚未提交的内容');document.body.append(document.createElement('aside'));await wait(500);
check('动态加载保留未提交的填写内容',get('pref-roles').value==='尚未提交的内容',get('pref-roles').value);
});
await step('恢复',async()=>{
await click(tabs[1]);const count=()=>Number(get('hidden-count-value').textContent);
check('记录数量',count()===blocked(),count());
let wl=all('whitelist-recruiter-')[0];
if(wl){await click(wl);check('白名单添加',!!all('remove-whitelist-').length);await click(all('remove-whitelist-')[0]);check('移除白名单',!all('remove-whitelist-').length,[blocked(),count()])}else check('白名单入口',false);
let n=count();await click(all('restore-one-')[0]);check('记录单条恢复',count()===n-1,[n,count()]);
await click('select-all-hidden');await click('batch-restore-btn');check('全选与批量恢复',!count()&&!blocked(),[count(),blocked()]);
});
return results;
});
results.push(...rows);
await page.reload({waitUntil:'domcontentloaded'});
await page.waitForSelector('#jobshield-floating-toolbar-host',{timeout:3000});
await new Promise(r=>setTimeout(r,500));
const n=await page.$$eval('[data-jobshield-action=BLOCK]',es=>es.length);
log('刷新后恢复记录继续生效',n===0,n);
}catch(e){log('环境异常',false,e.message)}finally{await b.close()}
const report=['JobShield 模块检查','', '使用隔离 Chrome 和合成岗位。待查表示结果偏离预期或检查未能执行。开关逐项验证切换和还原，记录对应拦截数量。后台生命周期另用模拟 API 验证。','', '| 检查 | 结果 | 观测值 |','|---|---|---|',...results.map(r=>'| '+r.join(' | ')+' |')].join('\n');
writeFileSync('jobshield-review.md',report);
console.log(report);
