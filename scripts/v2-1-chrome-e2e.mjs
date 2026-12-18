import puppeteer from 'puppeteer-core';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { cp, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

function render30JobsPageHtml(cityLabel, count, idPrefix) {
  let cards = '';
  for (let i = 1; i <= count; i++) {
    const isTarget = i % 5 === 0;
    const isScam = i === 7;
    const jobId = `${idPrefix}_job_${i}`;
    const title = isScam
      ? `居家刷单兼职录入 #${i}`
      : isTarget
        ? `新媒体运营专员 #${i}（全职）`
        : `门店行政助理 #${i}`;
    const salary = isTarget ? '4.5-6.5K' : '3-4.5K';
    const desc = isScam
      ? '办理入职前需缴纳600元工服保证金，刷单垫资立返佣金。'
      : isTarget
        ? '负责短视频内容策划与日常剪辑运营，双休五险一金。'
        : '负责日常资料归档与办公接待。';
    cards += `
      <li class="card-area" id="li-${jobId}" data-encrypt-jobid="${jobId}">
        <div class="job-card-wrap">
          <div class="job-card-box" onclick="window.__selectBossJob('${jobId}', '${title}', '${salary}')">
            <div class="job-info">
              <div class="job-title">
                <a href="/job_detail/${jobId}.html" target="_blank" class="job-name" onclick="event.preventDefault()">${title}</a>
                <span class="job-salary">${salary}</span>
              </div>
              <ul class="tag-list"><li>在校/应届</li><li>大专</li><li>${isTarget ? '短视频' : '文员'}</li></ul>
            </div>
            <div class="job-card-footer">
              <a href="/gongsi/c_${i}.html" class="boss-info"><span class="boss-name">${cityLabel}企业 #${i}</span></a>
              <span class="company-location">${cityLabel}·核心区</span>
              <div class="info-desc">${desc}</div>
            </div>
          </div>
        </div>
      </li>`;
  }

  return `<!DOCTYPE html>
<html lang="zh-CN" data-jobshield-testbench="true">
<head>
  <meta charset="UTF-8" />
  <title>BOSS直聘 2.1 真实 Chrome 30岗验收靶场</title>
  <style>
    body { margin: 0; font-family: system-ui, sans-serif; background: #f4f6f9; }
    .job-search-wrapper { background: #fff; padding: 12px 24px; display: flex; gap: 10px; border-bottom: 1px solid #e2e8f0; }
    .main-split { display: grid; grid-template-columns: 440px 1fr; gap: 16px; max-width: 1220px; margin: 16px auto; padding: 0 16px; }
    ul.rec-job-list { list-style: none; padding: 0; margin: 0; }
    li.card-area { margin-bottom: 10px; background: #fff; border-radius: 8px; padding: 10px; border: 1px solid #e2e8f0; }
    .job-detail-box { position: sticky; top: 16px; height: fit-content; background: #fff; border-radius: 10px; padding: 18px; border: 1px solid #e2e8f0; }
    .featured-3col-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; max-width: 1220px; margin: 16px auto 120px; padding: 0 16px; }
    .grid-item { background: #fff; padding: 10px; border-radius: 8px; border: 1px solid #e2e8f0; }
  </style>
</head>
<body>
  <div class="job-search-wrapper">
    <div class="search-input-box">
      <input class="ipt-search" id="boss-search-input" type="text" placeholder="搜索职位、公司" value="" />
      <button type="button" class="btn-search" id="boss-search-btn" onclick="window.__lastSearchedKeyword = document.getElementById('boss-search-input').value">搜索</button>
    </div>
    <div class="condition-filter-box">
      <a href="/web/geek/jobs?city=101230100" onclick="event.preventDefault(); window.__selectedCityFilter='福州'">福州</a>
      <a href="/web/geek/jobs?city=101230500" onclick="event.preventDefault(); window.__selectedCityFilter='泉州'">泉州</a>
      <a href="javascript:;" onclick="window.__selectedExpFilter='在校/应届'">在校/应届</a>
      <a href="javascript:;" onclick="window.__selectedEmpFilter='全职'">全职</a>
    </div>
    <button type="button" id="sim-load-more" onclick="window.__appendMoreJobs()">加载更多5岗</button>
    <button type="button" id="sim-spa-switch" onclick="window.__switchSpaCity()">SPA切换城市</button>
  </div>

  <div class="main-split">
    <ul class="rec-job-list" id="boss-job-list">${cards}</ul>
    <div class="job-detail-box" id="boss-detail-pane" data-encrypt-jobid="${idPrefix}_job_1">
      <div class="job-detail-header">
        <div class="job-detail-info">
          <span class="job-name" id="detail-title">门店行政助理 #1</span>
          <span class="job-salary" id="detail-salary">3-4.5K</span>
        </div>
        <div style="margin-top:10px;display:flex;gap:10px;">
          <button type="button" class="op-btn-like" id="native-like-btn" onclick="window.__likedJob = document.getElementById('boss-detail-pane').getAttribute('data-encrypt-jobid')">感兴趣</button>
          <button type="button" class="btn-startchat" id="native-chat-btn" onclick="window.__chattedJob = document.getElementById('boss-detail-pane').getAttribute('data-encrypt-jobid')">立即沟通</button>
        </div>
      </div>
      <a id="detail-anchor" href="/job_detail/${idPrefix}_job_1.html">职位详情链接</a>
      <div class="job-detail-body" style="margin-top:10px;">正规企业直招岗位职责详情描述，周末双休五险一金，不收任何押金。</div>
    </div>
  </div>

  <section class="featured-3col-grid" id="three-col-grid">
    <div class="grid-item">精选网格展示卡 A</div>
    <div class="grid-item">精选网格展示卡 B</div>
    <div class="grid-item">精选网格展示卡 C</div>
  </section>

  <script>
    window.__lastSearchedKeyword = '';
    window.__chattedJob = '';
    window.__likedJob = '';
    window.__selectBossJob = function(jobId, title, salary) {
      const pane = document.getElementById('boss-detail-pane');
      pane.setAttribute('data-encrypt-jobid', jobId);
      document.getElementById('detail-title').textContent = title;
      document.getElementById('detail-salary').textContent = salary;
      document.getElementById('detail-anchor').setAttribute('href', '/job_detail/' + jobId + '.html');
    };
    let extraSeq = 30;
    window.__appendMoreJobs = function() {
      const ul = document.getElementById('boss-job-list');
      for (let k = 1; k <= 5; k++) {
        extraSeq++;
        const jid = '${idPrefix}_job_' + extraSeq;
        const li = document.createElement('li');
        li.className = 'card-area';
        li.id = 'li-' + jid;
        li.setAttribute('data-encrypt-jobid', jid);
        li.innerHTML = '<div class="job-card-wrap"><div class="job-card-box" onclick="window.__selectBossJob(\\'' + jid + '\\', \\'新媒体运营增量 #' + extraSeq + '\\', \\'5-7K\\')"><div class="job-info"><div class="job-title"><a href="/job_detail/' + jid + '.html" class="job-name" onclick="event.preventDefault()">新媒体运营增量 #' + extraSeq + '</a><span class="job-salary">5-7K</span></div><ul class="tag-list"><li>在校/应届</li><li>短视频</li></ul></div><div class="job-card-footer"><span class="boss-name">增量传媒 #' + extraSeq + '</span><span class="company-location">${cityLabel}·高新区</span></div></div></div>';
        ul.appendChild(li);
      }
    };
    window.__switchSpaCity = function() {
      history.pushState({}, '', '/web/geek/jobs?city=101230100&query=新媒体运营');
      const ul = document.getElementById('boss-job-list');
      ul.innerHTML = '';
      for (let m = 1; m <= 8; m++) {
        const jid = 'fuzhou_spa_' + m;
        const li = document.createElement('li');
        li.className = 'card-area';
        li.setAttribute('data-encrypt-jobid', jid);
        li.innerHTML = '<div class="job-card-wrap"><div class="job-card-box"><div class="job-info"><div class="job-title"><a href="/job_detail/' + jid + '.html" class="job-name">福州新媒体运营 #' + m + '</a><span class="job-salary">4.5-6.5K</span></div></div><div class="job-card-footer"><span class="boss-name">福州文创 #' + m + '</span><span class="company-location">福州·鼓楼区</span></div></div></div>';
        ul.appendChild(li);
      }
    };
  </script>
</body>
</html>`;
}

const tempDir = await mkdtemp(join(tmpdir(), 'jobshield-v2-1-e2e-'));
const server = createServer((req, res) => {
  const url = req.url || '/';
  if (url.startsWith('/job_detail/')) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<html><body><div class="job-detail-section"><div class="job-detail-body">真实职位详情页</div></div></body></html>');
    return;
  }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(render30JobsPageHtml('泉州', 30, 'qz30'));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;

const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  pipe: true,
  enableExtensions: true
});

try {
  const srcManifest = JSON.parse(await readFile(resolve('manifest.json'), 'utf8'));
  const distManifest = JSON.parse(await readFile(resolve('dist/manifest.json'), 'utf8'));
  const buildReport = JSON.parse(await readFile(resolve('dist/build-report.json'), 'utf8'));
  assert.equal(srcManifest.version, '1.0.2');
  assert.equal(distManifest.version, '1.0.2');
  assert.equal(buildReport.productVersion, '1.0.2');

  const extCopyDir = join(tempDir, 'unpacked-ext');
  await cp(resolve('dist'), extCopyDir, { recursive: true });
  const testManifestPath = join(extCopyDir, 'manifest.json');
  const testManifest = JSON.parse(await readFile(testManifestPath, 'utf8'));
  testManifest.host_permissions = ['http://127.0.0.1/*'];
  testManifest.content_scripts[0].matches = ['http://127.0.0.1/*'];
  await writeFile(testManifestPath, JSON.stringify(testManifest, null, 2));

  const extId = await browser.installExtension(extCopyDir);
  const swTarget = await browser.waitForTarget(
    (t) => t.type() === 'service_worker' && t.url().includes(extId),
    { timeout: 6000 }
  );

  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });
  const pageErrors = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));

  await page.goto(`http://127.0.0.1:${port}/web/geek/jobs?city=101230500`, {
    waitUntil: 'networkidle0'
  });
  await page.waitForSelector('#jobshield-floating-toolbar-host', { timeout: 5000 });

  // 1. 零人工点击：验证悬浮工具栏显示 v1.0.2，且右侧发现中心已自动展开并渲染全部 30 条有效岗位！
  await page.waitForFunction(() => {
    const host = document.getElementById('jobshield-floating-toolbar-host');
    const sr = host && host.shadowRoot;
    if (!sr) return false;
    const drawer = sr.querySelector('[data-testid="inpage-drawer"]');
    const count = sr.querySelector('[data-testid="discovery-count-value"]')?.textContent;
    const cards = sr.querySelectorAll('.js-discovery-card').length;
    return drawer && !drawer.classList.contains('js-drawer-hidden') && count === '30' && cards === 30;
  }, { timeout: 5000 });

  const toolbarVer = await page.evaluate(() => {
    const sr = document.getElementById('jobshield-floating-toolbar-host').shadowRoot;
    return sr.querySelector('[data-testid="toolbar-version-badge"]').textContent;
  });
  assert.equal(toolbarVer, 'v1.0.2');

  // 2. 验证三列 CSS Grid 保持原样未坍缩，且诈骗岗位 #7 被自动 BLOCK 隐藏
  const layoutCheck = await page.evaluate(() => {
    const gridStyle = getComputedStyle(document.getElementById('three-col-grid'));
    const scamCard = document.getElementById('li-qz30_job_7');
    const chatBtnRect = document.getElementById('native-chat-btn').getBoundingClientRect();
    const drawerRect = document
      .getElementById('jobshield-floating-toolbar-host')
      .shadowRoot.querySelector('[data-testid="inpage-drawer"]')
      .getBoundingClientRect();
    // 验证右下角发现中心绝不遮挡右上角 BOSS 原生“立即沟通”按钮
    const overlapsChatBtn = !(
      drawerRect.top > chatBtnRect.bottom ||
      drawerRect.bottom < chatBtnRect.top ||
      drawerRect.left > chatBtnRect.right ||
      drawerRect.right < chatBtnRect.left
    );
    return {
      gridCols: gridStyle.gridTemplateColumns.split(/\s+/).length,
      scamVisual: scamCard.getAttribute('data-jobshield-visual'),
      overlapsChatBtn
    };
  });
  assert.equal(layoutCheck.gridCols, 3);
  assert.equal(layoutCheck.scamVisual, 'blocked');
  assert.equal(layoutCheck.overlapsChatBtn, false);

  // 3. 在真实浏览器 Shadow DOM 中配置一次求职偏好并切换“匹配度优先”纵向 Flex 排序
  await page.evaluate(() => {
    const sr = document.getElementById('jobshield-floating-toolbar-host').shadowRoot;
    sr.querySelector('[data-testid="pref-roles"]').value = '新媒体运营';
    sr.querySelector('[data-testid="pref-cities"]').value = '泉州，福州';
    sr.querySelector('[data-testid="pref-salary-min"]').value = '4';
    sr.querySelector('[data-testid="pref-salary-max"]').value = '7';
    sr.querySelector('[data-testid="pref-focus-keywords"]').value = '短视频';
    sr.querySelector('[data-testid="preference-form"]').dispatchEvent(
      new Event('submit', { bubbles: true, cancelable: true })
    );
  });

  await page.waitForFunction(() => {
    const sr = document.getElementById('jobshield-floating-toolbar-host').shadowRoot;
    return sr.querySelector('[data-testid="cat-filter-high_match"]')?.textContent?.includes('(6)');
  }, { timeout: 4000 });

  await page.evaluate(() => {
    const sr = document.getElementById('jobshield-floating-toolbar-host').shadowRoot;
    sr.querySelector('[data-testid="sort-mode-match_first"]').click();
  });
  await page.waitForFunction(
    () => document.getElementById('boss-job-list').classList.contains('jobshield-flex-sortable-list'),
    { timeout: 3000 }
  );

  // 4. 点击“[应用到 BOSS 搜索]” -> 验证真实填入 BOSS 原生搜索框并触发搜索
  await page.evaluate(() => {
    const sr = document.getElementById('jobshield-floating-toolbar-host').shadowRoot;
    sr.querySelector('[data-testid="apply-boss-search-btn"]').click();
  });
  const searchedKw = await page.evaluate(() => window.__lastSearchedKeyword);
  assert.equal(searchedKw, '新媒体运营');

  // 5. 动态加载更多 5 个岗位 -> 自动增量更新为 35 条
  await page.click('#sim-load-more');
  await page.waitForFunction(() => {
    const sr = document.getElementById('jobshield-floating-toolbar-host').shadowRoot;
    return sr.querySelector('[data-testid="discovery-count-value"]')?.textContent === '35';
  }, { timeout: 4000 });

  // 6. 点击发现中心第 25 号岗位 -> 验证真实切换右侧 BOSS 原生职位详情，再点击原生“立即沟通”！
  await page.evaluate(() => {
    const sr = document.getElementById('jobshield-floating-toolbar-host').shadowRoot;
    const card = sr.querySelector('.js-discovery-card[data-job-id="job:qz30_job_25"]');
    card.querySelector('[data-action="locate-native-job"]').click();
  });
  const selectedDetailTitle = await page.$eval('#detail-title', (el) => el.textContent);
  assert.equal(selectedDetailTitle, '新媒体运营专员 #25（全职）');

  await page.click('#native-chat-btn');
  const chattedId = await page.evaluate(() => window.__chattedJob);
  assert.equal(chattedId, 'qz30_job_25');
  await page.waitForFunction(() => {
    const sr = document.getElementById('jobshield-floating-toolbar-host').shadowRoot;
    const card = sr.querySelector('.js-discovery-card[data-job-id="job:qz30_job_25"]');
    return card?.textContent?.includes('已沟通');
  }, { timeout: 3000 });

  // 7. SPA 路由切换城市 -> 验证旧 35 岗自动清理并更新为新城市 8 岗
  await page.click('#sim-spa-switch');
  await page.waitForFunction(() => {
    const sr = document.getElementById('jobshield-floating-toolbar-host').shadowRoot;
    return sr.querySelector('[data-testid="discovery-count-value"]')?.textContent === '8';
  }, { timeout: 4000 });

  // 8. 页面刷新 -> 验证偏好持久化恢复且 30 岗自动重新发现与评分
  await page.reload({ waitUntil: 'networkidle0' });
  await page.waitForFunction(() => {
    const sr = document.getElementById('jobshield-floating-toolbar-host')?.shadowRoot;
    return (
      sr?.querySelector('[data-testid="discovery-count-value"]')?.textContent === '30' &&
      sr?.querySelector('[data-testid="cat-filter-high_match"]')?.textContent?.includes('(6)')
    );
  }, { timeout: 5000 });

  // 9. 打开扩展 Popup 验证 v1.0.2 全链路版本一致性与诊断 JSON 导出
  const popup = await browser.newPage();
  await popup.goto(`chrome-extension://${extId}/${srcManifest.action.default_popup}`, {
    waitUntil: 'networkidle0'
  });
  const loadedVer = await popup.evaluate(() => chrome.runtime.getManifest().version);
  assert.equal(loadedVer, '1.0.2');

  const dlSession = await popup.createCDPSession();
  await dlSession.send('Browser.setDownloadBehavior', {
    behavior: 'allow',
    downloadPath: tempDir
  });
  await popup.click('details > summary');
  await popup.waitForFunction(
    () => document.querySelector('details pre')?.textContent?.includes('v1.0.2'),
    { timeout: 3500 }
  );
  await popup.click('details button:nth-of-type(2)');
  let diagRaw = null;
  for (let i = 0; i < 30 && !diagRaw; i++) {
    await new Promise((r) => setTimeout(r, 100));
    diagRaw = await readFile(join(tempDir, 'JobShield-diagnostics.json'), 'utf8').catch(() => null);
  }
  const diag = JSON.parse(diagRaw);
  assert.equal(diag.productVersion, '1.0.2');
  assert.equal(diag.manifestVersion, '1.0.2');
  assert.equal(diag.extensionVersion, '1.0.2');
  assert.equal(diag.scriptVersion, '1.0.2');
  assert(diag.records.some((r) => r.scriptContext === 'worker'));
  assert(diag.records.some((r) => r.scriptContext === 'content'));
  assert(diag.records.some((r) => r.scriptContext === 'popup'));

  // 10. 扩展重新加载与页面动态变更并发冲突测试：旧 Content Script 安全卸载，0 未捕获错误
  const swSession = await swTarget.createCDPSession();
  await swSession.send('Runtime.evaluate', {
    expression: 'setTimeout(() => chrome.runtime.reload(), 80)'
  });
  await new Promise((r) => setTimeout(r, 1300));
  await page.click('#sim-load-more');
  await page.waitForSelector('#jobshield-floating-toolbar-host', {
    hidden: true,
    timeout: 4000
  });
  assert.deepEqual(pageErrors, []);

  console.log('JobShield 2.1 (v1.0.2) Real Chrome 30-job E2E verification PASSED:', {
    version: loadedVer,
    buildId: diag.gitCommit,
    buildTime: diag.buildTimestamp,
    diagnosticRecords: diag.records.length,
    uncaughtPageErrors: pageErrors.length
  });
} finally {
  server.close();
  await browser.close();
}
