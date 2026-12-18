// Run from project root after building: node scripts/offline-review.mjs
import puppeteer from 'puppeteer-core';
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true
});
try {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.setOfflineMode(true);
  await page.setContent('<html data-jobshield-testbench><body><ul class="rec-job-list"></ul></body></html>');
  await page.evaluate(() => {
    window.addJob = (id, salary, desc) => {
      const el = document.createElement('li');
      el.id = 'job' + id;
      el.className = 'card-area';
      el.dataset.jobId = 'demo' + id;
      el.innerHTML = '<a class="job-name" href="/job_detail/demo' + id + '.html">运维工程师</a><span class="salary">' + salary + '</span><span class="company-name">测试科技</span><span class="company-location">泉州</span><div class="job-desc"></div>';
      el.querySelector('.job-desc').textContent = desc;
      document.querySelector('ul').append(el);
    };
    addJob(1, '5-6K', '负责设备维护');
    addJob(2, '12-15K', '负责网络设备巡检工作，维护服务器集群并编写运维手册');
    addJob(3, '30-50K', '入职前必须缴纳押金500元');
  });
  await page.addScriptTag({path:'dist/content.js'});
  const result = await page.evaluate(async () => {
    const wait = (ms=400) => new Promise(r => setTimeout(r, ms));
    const bar = document.querySelector('#jobshield-floating-toolbar-host').shadowRoot;
    const action = el => el.dataset.jobshieldAction || 'PASS';
    const badge = el => el.querySelector('[data-jobshield-discovery-host]')?.shadowRoot.textContent.split('岗位匹配度').pop();
    const buttons = () => [...bar.querySelectorAll('.js-pill-btn')].map(x=>x.innerText);
    const out = {};
    await wait();
    const one = document.querySelector('#job1'), three = document.querySelector('#job3');
    out.start = [action(three),buttons(),badge(one)];
    out.sort = {};
    for (const mode of ['salary_first','quality_first','match_first','low_risk_first','platform_default']) {
      const s = bar.querySelector('select');
      s.value = mode;
      s.dispatchEvent(new Event('change',{bubbles:true}));
      await wait();
      out.sort[mode] = [...document.querySelectorAll('li')].sort((a,b)=>a.getBoundingClientRect().top-b.getBoundingClientRect().top).map(x=>x.id);
    }
    const toggle = () => bar.querySelector('.js-pill-btn').click();
    toggle();
    await wait();
    out.paused = [buttons(),action(three),badge(three)];
    toggle();
    await wait();
    out.resumed = [buttons(),action(three)];
    three.querySelector('[data-jobshield-host]')?.shadowRoot.querySelector('[data-action=restore]')?.click();
    await wait();
    out.restore = [buttons(),action(three),badge(three)];
    const desc = one.querySelector('.job-desc');
    desc.firstChild.data = '入职前必须缴纳押金500元';
    await wait();
    out.textOnly = [action(one),badge(one)];
    document.body.append(document.createElement('hr'));
    await wait();
    out.otherChange = action(one);
    desc.textContent = '负责设备维护';
    await wait();
    out.cleared = [action(one),buttons()];
    const samples = ['无需缴纳押金','无需缴纳押金，但必须交纳保证金500元','负责投标保证金台账管理','入职先交500元押金','入职先付500元押金','入职先交五百元押金','请勿缴纳押金500元','入职需要交500元押金','入职先转500元作为押金','入职需支付工服费200元','入职前要交押金500块','入职前先支付500元押金','不需要缴纳押金500元','入职前必须缴纳押金500元，离职全额退还'];
    samples.forEach((s,i)=>addJob(4+i,'6-8K',s));
    await wait(700);
    out.samples = samples.map((s,i)=>[s,action(document.querySelector('#job'+(4+i)))]);
    document.body.insertAdjacentHTML('beforeend','<div class="job-detail-box"><span class="job-name">运维工程师</span><div class="job-sec-text">入职前必须缴纳押金500元</div></div>');
    await wait();
    out.detail = [action(document.querySelector('.job-detail-box')),badge(one)];
    const start = performance.now();
    for(let i=100;i<200;i++) addJob(i,'5-6K','日常设备管理');

    while(!document.querySelector('#job199 [data-jobshield-discovery-host]') && performance.now()-start<5000) await wait(20);
    out.batchMs = Math.round(performance.now()-start);
    out.badges = [...document.querySelectorAll('li')].filter(el=>Number(el.id.slice(3))>=100 && el.querySelectorAll('[data-jobshield-discovery-host]').length===1).length;
    let changes = 0;
    await wait();
    const observer = new MutationObserver(m=>changes+=m.length);
    observer.observe(document.body,{childList:true,subtree:true});
    await wait(1200);
    observer.disconnect();
    out.idleChanges = changes;
    return out;
  });
  console.log(JSON.stringify({result,errors},null,2));
} finally {
  await browser.close();
}
