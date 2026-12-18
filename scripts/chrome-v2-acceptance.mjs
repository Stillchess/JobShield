import puppeteer from 'puppeteer-core';
import { resolve } from 'node:path';
import { readFileSync } from 'node:fs';

const CHROME_EXECUTABLE = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const manifest = JSON.parse(readFileSync('dist/manifest.json', 'utf8'));

const FIXTURE_HTML = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <style>
    body { margin: 0; font-family: sans-serif; }
    ul.rec-job-list { list-style: none; padding: 0; margin: 0; width: 640px; }
    li.card-area { padding: 12px; margin-bottom: 10px; border: 1px solid #e2e8f0; border-radius: 8px; }
    #home-grid { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 12px; width: 900px; }
  </style>
</head>
<body>
  <header id="top-nav">BOSS 顶部栏</header>
  <ul class="rec-job-list" id="main-list">
    <li class="list-tip" id="lead-tip">推荐职位提示条</li>
    <li id="c-low" class="card-area">
      <a class="job-name" href="/job_detail/c_low_1.html">行政专员</a>
      <span class="job-salary">5-7K</span>
      <span class="company-location">北京</span>
      <span class="company-name">北方商贸</span>
    </li>
    <li id="c-scam" class="card-area">
      <a class="job-name" href="/job_detail/c_scam_2.html">前端兼职录入</a>
      <span class="job-salary">25-35K</span>
      <span class="company-location">杭州</span>
      <div class="job-desc">入职前必须缴纳500元服装押金，刷单垫资返利。</div>
    </li>
    <li id="c-gem" class="card-area">
      <a class="job-name" href="/job_detail/c_gem_3.html">资深前端工程师（全职）</a>
      <span class="job-salary">25-35K·15薪</span>
      <span class="company-location">杭州·西湖区</span>
      <span class="company-name">星云科技</span>
      <ul class="tag-list"><li>3-5年</li><li>本科</li><li>TypeScript</li><li>远程办公</li></ul>
      <button type="button" id="native-chat-btn">立即沟通</button>
    </li>
    <li class="load-more" id="tail-sentinel">加载更多...</li>
  </ul>
  <div id="home-grid">
    <div class="job-card-box" id="grid-1">
      <a class="job-name" href="/job_detail/grid_1.html">Java开发</a>
      <span class="job-salary">12-18K</span>
      <span class="company-location">上海</span>
    </div>
    <div class="job-card-box" id="grid-2">
      <a class="job-name" href="/job_detail/grid_2.html">前端开发工程师（全职）</a>
      <span class="job-salary">24-32K</span>
      <span class="company-location">杭州</span>
      <ul class="tag-list"><li>TypeScript</li><li>远程办公</li></ul>
    </div>
  </div>
</body>
</html>`;

const checks = [];
function record(name, passed, detail = '') {
  checks.push({ name, passed: Boolean(passed), detail });
}

const browser = await puppeteer.launch({
  executablePath: CHROME_EXECUTABLE,
  headless: true,
  enableExtensions: true,
  pipe: true
});

try {
  const extId = await browser.installExtension(resolve('dist'));
  record('1. 真实 Chrome 加载 MV3 扩展 (installExtension)', Boolean(extId), extId);

  const page = await browser.newPage();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));

  await page.setRequestInterception(true);
  page.on('request', (req) => {
    if (req.isNavigationRequest()) {
      void req.respond({
        status: 200,
        contentType: 'text/html; charset=utf-8',
        body: FIXTURE_HTML
      });
    } else {
      void req.abort();
    }
  });

  await page.goto('https://www.zhipin.com/web/geek/jobs', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#jobshield-floating-toolbar-host', { timeout: 4000 });
  await new Promise((r) => setTimeout(r, 400));

  // 打开独立扩展 Popup 验证 MV3 Promise Storage 保存、回读与跨页实时同步
  const popup = await browser.newPage();
  await popup.goto(`chrome-extension://${extId}/${manifest.action.default_popup}`, {
    waitUntil: 'domcontentloaded'
  });
  await popup.waitForSelector('[data-testid="nav-tab-job-discovery"]', { timeout: 3000 });
  await popup.click('[data-testid="nav-tab-job-discovery"]');
  await popup.waitForSelector('[data-testid="preference-form"]', { timeout: 3000 });

  const weightInputsCount = await popup.$$eval(
    'input[name^="weight_"]',
    (els) => els.length
  );
  record('2. 普通用户界面不暴露复杂权重输入框', weightInputsCount === 0, weightInputsCount);

  await popup.$eval('[data-testid="pref-salary-min"]', (el) => (el.value = '22'));
  await popup.$eval('[data-testid="pref-salary-max"]', (el) => (el.value = '36'));
  await popup.$eval('[data-testid="pref-cities"]', (el) => (el.value = '杭州'));
  await popup.$eval('[data-testid="pref-roles"]', (el) => (el.value = '前端'));
  await popup.$eval('[data-testid="pref-focus-keywords"]', (el) => (el.value = 'TypeScript'));
  await popup.click('[data-testid="pref-employment-full_time"]');
  await popup.click('[data-testid="pref-arrangement-remote"]');
  await popup.click('[data-testid="save-preferences-btn"]');
  await new Promise((r) => setTimeout(r, 450));

  const saveStatusText = await popup.$eval(
    '[data-testid="preference-save-status"]',
    (el) => el.textContent || ''
  );
  record('3. 真实 chrome.storage.local 保存偏好并回读校验成功', saveStatusText.includes('偏好已保存'), saveStatusText);

  // 在 Popup 切换到匹配度优先排序
  await popup.click('[data-testid="sort-mode-match_first"]');
  await new Promise((r) => setTimeout(r, 450));

  // 检查页面侧自动更新（无需手动点击重算）、轻量芯片高度、高匹配左缘高亮、前后哨兵顺序与三列 Grid 安全降级
  const liveDomMetrics = await page.evaluate(() => {
    const gem = document.getElementById('c-gem');
    const low = document.getElementById('c-low');
    const scam = document.getElementById('c-scam');
    const leadTip = document.getElementById('lead-tip');
    const tailSentinel = document.getElementById('tail-sentinel');
    const homeGrid = document.getElementById('home-grid');
    const grid2 = document.getElementById('grid-2');

    const gemHost = gem.querySelector('[data-jobshield-discovery-host="true"]');
    const strip = gemHost?.shadowRoot?.querySelector('[data-testid="inline-discovery-strip"]');
    const stripHeight = strip ? Math.round(strip.getBoundingClientRect().height) : -1;
    const detailHidden = gemHost?.shadowRoot?.querySelector('[data-testid="inline-discovery-detail"]')?.hidden;

    const topPositions = {
      leadTip: Math.round(leadTip.getBoundingClientRect().top),
      gem: Math.round(gem.getBoundingClientRect().top),
      low: Math.round(low.getBoundingClientRect().top),
      scam: Math.round(scam.getBoundingClientRect().top),
      tailSentinel: Math.round(tailSentinel.getBoundingClientRect().top)
    };

    const drawerEl = document
      .getElementById('jobshield-floating-toolbar-host')
      ?.shadowRoot?.querySelector('[data-testid="inpage-drawer"]');
    // 测量抽屉配置宽度
    const gridComputedDisplay = window.getComputedStyle(homeGrid).display;
    const gridDegradedSafe =
      gridComputedDisplay === 'grid' &&
      !homeGrid.classList.contains('jobshield-flex-sortable-list') &&
      grid2.style.order === '' &&
      grid2.getAttribute('data-jobshield-highlight') === 'high-match';

    return {
      gemHighlighted: gem.getAttribute('data-jobshield-highlight') === 'high-match',
      scamBlocked: scam.getAttribute('data-jobshield-visual') === 'blocked',
      stripHeight,
      detailHidden,
      topPositions,
      gridDegradedSafe,
      drawerExists: Boolean(drawerEl)
    };
  });

  record(
    '4. 页面自动高亮优质岗位且内联芯片保持单行紧凑 (<= 36px，详情默认收起)',
    liveDomMetrics.gemHighlighted &&
      liveDomMetrics.stripHeight > 0 &&
      liveDomMetrics.stripHeight <= 36 &&
      liveDomMetrics.detailHidden === true,
    { stripHeight: liveDomMetrics.stripHeight, detailHidden: liveDomMetrics.detailHidden }
  );

  record(
    '5. 真实浏览器纵向列表视觉排序正确（前置提示置顶、高匹配第一、BLOCK 诈骗置底、尾部哨兵在最末）',
    liveDomMetrics.scamBlocked &&
      liveDomMetrics.topPositions.leadTip < liveDomMetrics.topPositions.gem &&
      liveDomMetrics.topPositions.gem < liveDomMetrics.topPositions.low &&
      liveDomMetrics.topPositions.low < liveDomMetrics.topPositions.scam &&
      liveDomMetrics.topPositions.scam < liveDomMetrics.topPositions.tailSentinel,
    liveDomMetrics.topPositions
  );

  record(
    '6. 真实浏览器三列 CSS Grid 自动检测并安全降级为轻量高亮（未破坏多列网格）',
    liveDomMetrics.gridDegradedSafe,
    liveDomMetrics.gridDegradedSafe
  );

  // 验证页内抽屉未提交草稿在页面动态插入节点时完整保留
  const draftPreserved = await page.evaluate(async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const shadow = document.getElementById('jobshield-floating-toolbar-host').shadowRoot;
    shadow.querySelector('[data-testid="toolbar-toggle-drawer"]').click();
    await wait(200);
    shadow.querySelector('[data-testid="nav-tab-job-discovery"]').click();
    await wait(200);

    const roleInput = shadow.querySelector('[data-testid="pref-roles"]');
    roleInput.focus();
    roleInput.value = '未提交的草稿文本';
    roleInput.dispatchEvent(new Event('input', { bubbles: true }));
    await wait(150);

    // 模拟页面外部动态新增节点触发 MutationObserver + scanAndApply
    const dyn = document.createElement('li');
    dyn.className = 'card-area';
    dyn.innerHTML = '<a class="job-name" href="/job_detail/dyn_99.html">测试工程师</a><span class="job-salary">15-20K</span>';
    document.getElementById('main-list').appendChild(dyn);
    await wait(350);

    return shadow.querySelector('[data-testid="pref-roles"]').value === '未提交的草稿文本';
  });
  record('7. 动态加载新岗位时保留用户未提交的偏好草稿', draftPreserved, draftPreserved);

  // 验证页面刷新后偏好持久化恢复
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#jobshield-floating-toolbar-host', { timeout: 4000 });
  await new Promise((r) => setTimeout(r, 400));
  const afterReloadHighlighted = await page.$eval(
    '#c-gem',
    (el) => el.getAttribute('data-jobshield-highlight') === 'high-match'
  );
  record('8. 页面刷新后自动恢复已保存偏好并高亮匹配岗位', afterReloadHighlighted, afterReloadHighlighted);

  record('9. 运行全程零未捕获页面异常', pageErrors.length === 0, pageErrors);

  await popup.close();
} finally {
  await browser.close();
}

const failed = checks.filter((c) => !c.passed);
for (const c of checks) {
  console.log(`${c.passed ? '[PASS]' : '[FAIL]'} ${c.name} -> ${JSON.stringify(c.detail)}`);
}
if (failed.length > 0) {
  process.exit(1);
}
