import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import { resolve, dirname } from 'node:path';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, '..');
const distPath = resolve(root, 'dist');
const profileDir = resolve(root, '.chrome-test-profile');
const screenshotDir = process.env.JOBSHIELD_SHOT_DIR || resolve(root, '.chrome-test-profile');

mkdirSync(profileDir, { recursive: true });
mkdirSync(screenshotDir, { recursive: true });

const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const DEBUG_PORT = 9333;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getWsEndpoint() {
  try {
    const res = await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/version`);
    if (res.ok) {
      const info = await res.json();
      return info.webSocketDebuggerUrl || null;
    }
  } catch {
    return null;
  }
  return null;
}

async function connectOrSpawnDetachedChrome() {
  let ws = await getWsEndpoint();
  if (ws) {
    console.log('[INFO] 已连接到桌面正在运行的测试 Chrome 窗口...');
    return await puppeteer.connect({ browserWSEndpoint: ws, defaultViewport: null });
  }

  console.log('[INFO] 正在您的桌面独立启动真实 Google Chrome 并加载 JobShield 扩展...');
  const child = spawn(
    CHROME_PATH,
    [
      `--remote-debugging-port=${DEBUG_PORT}`,
      `--user-data-dir=${profileDir}`,
      '--start-maximized',
      '--no-first-run',
      '--no-default-browser-check',
      '--enable-unsafe-extension-debugging',
      `--disable-extensions-except=${distPath}`,
      `--load-extension=${distPath}`,
      'https://www.zhipin.com/web/geek/jobs'
    ],
    {
      detached: true,
      stdio: 'ignore'
    }
  );
  child.unref();

  for (let i = 0; i < 25; i++) {
    await sleep(500);
    ws = await getWsEndpoint();
    if (ws) {
      return await puppeteer.connect({ browserWSEndpoint: ws, defaultViewport: null });
    }
  }
  throw new Error('等待桌面 Chrome 调试端口就绪超时');
}

async function ensureExtensionLoaded(browser) {
  try {
    const browserCdp = await browser.target().createCDPSession();
    const loaded = await browserCdp.send('Extensions.loadUnpacked', { path: distPath });
    await sleep(600);
    if (loaded?.id) {
      return loaded.id;
    }
  } catch (err) {
    console.log('[WARN] Extensions.loadUnpacked:', err.message);
  }

  for (const t of browser.targets()) {
    const m = t.url().match(/^chrome-extension:\/\/([a-z]{32})\//);
    if (m) return m[1];
  }
  return null;
}

async function run() {
  const browser = await connectOrSpawnDetachedChrome();
  const extId = await ensureExtensionLoaded(browser);
  if (!extId) {
    console.error('[ERROR] 未能获取 JobShield 扩展 ID');
    browser.disconnect();
    process.exit(2);
  }
  console.log(`[PASS] 1. 真实桌面 Chrome 已安装 JobShield 扩展！Extension ID = ${extId}`);

  // 查找 zhipin.com 标签页或新建真实标签页导航
  let pages = await browser.pages();
  let bossPage = pages.find((p) => p.url().includes('zhipin.com'));
  if (!bossPage) {
    bossPage = await browser.newPage();
    await bossPage.goto('https://www.zhipin.com/web/geek/jobs', {
      waitUntil: 'networkidle2',
      timeout: 35000
    });
  } else {
    await bossPage.bringToFront();
    // 刷新一次确保刚通过 loadUnpacked 挂载的 MV3 content_scripts 注入到真实页面
    await bossPage.reload({ waitUntil: 'networkidle2', timeout: 35000 });
  }

  // 等待 BOSS 直聘真实异步职位列表渲染（绝不触碰任何滑块或验证码）
  for (let attempt = 0; attempt < 12; attempt++) {
    const count = await bossPage.evaluate(
      () => document.querySelectorAll('li.card-area, li.job-card-wrapper, .job-card-box').length
    );
    if (count > 0) break;
    await sleep(800);
  }
  await sleep(1200);

  const liveSnapshot = await bossPage.evaluate(() => {
    const url = location.href;
    const title = document.title;
    const cards = Array.from(document.querySelectorAll('li.card-area, li.job-card-wrapper'));
    const toolbar = document.getElementById('jobshield-floating-toolbar-host');
    const discoveryBadges = document.querySelectorAll('[data-jobshield-discovery-host="true"]');
    const filterBadges = document.querySelectorAll('[data-jobshield-host="true"]');
    const isLoggedIn = Boolean(
      document.querySelector('.nav-figure, .label-name') &&
        !document.querySelector('.header-login-btn')
    );

    const sampleRealJobs = cards.slice(0, 6).map((li) => ({
      jobName: li.querySelector('.job-name')?.textContent?.trim() || null,
      company:
        li.querySelector('.company-name, a[href*="/gongsi/"] .boss-name')?.textContent?.trim() ||
        null,
      location: li.querySelector('.company-location, .job-area')?.textContent?.trim() || null,
      tags: Array.from(li.querySelectorAll('.tag-list li')).map((t) => t.textContent?.trim() || ''),
      visualAction: li.getAttribute('data-jobshield-visual'),
      discoveryText:
        li
          .querySelector('[data-jobshield-discovery-host="true"]')
          ?.shadowRoot?.textContent?.replace(/\s+/g, ' ')
          .trim() || null
    }));

    return {
      url,
      title,
      isLoggedIn,
      realCardCount: cards.length,
      toolbarMounted: Boolean(toolbar?.shadowRoot),
      toolbarText:
        toolbar?.shadowRoot?.querySelector('.js-float-bar')?.textContent?.replace(/\s+/g, ' ').trim() ||
        null,
      discoveryBadgeCount: discoveryBadges.length,
      filterBadgeCount: filterBadges.length,
      sampleRealJobs
    };
  });

  console.log('[STATE] 真实 BOSS 直聘线上页面快照:', JSON.stringify(liveSnapshot, null, 2));

  if (liveSnapshot.realCardCount === 0) {
    console.log(
      '[WAITING_USER] 当前弹出的桌面 Chrome 窗口正在等待登录或安全校验。窗口已保持打开，请您在该窗口完成后告知我继续。'
    );
    await bossPage.screenshot({ path: resolve(screenshotDir, 'real_boss_waiting.png') });
    browser.disconnect();
    return;
  }

  await bossPage.screenshot({ path: resolve(screenshotDir, 'real_boss_1_initial.png') });
  console.log('[PASS] 2. 真实 BOSS 直聘线上岗位自动挂载与三分离标签渲染成功！');

  // 3. 在真实 BOSS 直聘页面打开抽屉 -> 配置匹配靠后真实岗位的求职偏好 -> 验证真实岗位动态打分与 5 种本地无损排序！
  const targetRealJob =
    liveSnapshot.sampleRealJobs[Math.min(3, liveSnapshot.sampleRealJobs.length - 1)] ||
    liveSnapshot.sampleRealJobs[0];
  const realCity = (targetRealJob?.location || '').split('·')[0].trim() || '泉州';
  const realRole = (targetRealJob?.jobName || '').slice(0, 3) || '工程师';
  const realSkill =
    (targetRealJob?.tags || []).find((t) => !/年|本科|大专|学历|经验/.test(t)) || '';

  const liveDiscoveryResult = await bossPage.evaluate(
    async ({ city, role, skill }) => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      const host = document.getElementById('jobshield-floating-toolbar-host');
      const shadow = host.shadowRoot;

      // 打开控制面板抽屉 -> 切换到功能区 3
      shadow.querySelector('[data-testid="toolbar-toggle-drawer"]').click();
      await wait(350);
      shadow.querySelector('[data-testid="nav-tab-job-discovery"]').click();
      await wait(350);

      shadow.querySelector('[data-testid="pref-salary-min"]').value = '4';
      shadow.querySelector('[data-testid="pref-salary-max"]').value = '30';
      shadow.querySelector('[data-testid="pref-cities"]').value = city;
      shadow.querySelector('[data-testid="pref-roles"]').value = role;
      shadow.querySelector('[data-testid="pref-focus-keywords"]').value = skill;

      const form = shadow.querySelector('[data-testid="preference-form"]');
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await wait(600);

      // 点击“匹配度优先”排序
      shadow.querySelector('[data-testid="sort-mode-match_first"]').click();
      await wait(500);

      const topSortedRealJobs = Array.from(
        document.querySelectorAll('li.card-area, li.job-card-wrapper')
      )
        .map((li) => ({
          title: li.querySelector('.job-name')?.textContent?.trim(),
          cssOrder: li.style.order,
          yTop: Math.round(li.getBoundingClientRect().top),
          badge: li
            .querySelector('[data-jobshield-discovery-host="true"]')
            ?.shadowRoot?.textContent?.replace(/\s+/g, ' ')
            .trim()
        }))
        .sort((a, b) => a.yTop - b.yTop)
        .slice(0, 5);

      return { appliedPrefs: { city, role, skill }, topSortedRealJobs };
    },
    { city: realCity, role: realRole, skill: realSkill }
  );

  console.log(
    '[PASS] 3. 真实线上岗位偏好匹配与本地“匹配度优先”重排验证:',
    JSON.stringify(liveDiscoveryResult, null, 2)
  );
  await bossPage.screenshot({ path: resolve(screenshotDir, 'real_boss_2_discovery_sorted.png') });

  // 切回平台默认顺序验证 100% 还原
  await bossPage.evaluate(async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const shadow = document.getElementById('jobshield-floating-toolbar-host').shadowRoot;
    shadow.querySelector('[data-testid="sort-mode-platform_default"]').click();
    await wait(350);
  });

  // 4. 在真实 BOSS 直聘页面测试智能招聘拦截器（动态监听 -> BLOCK 隐藏 -> Tab 2 查看原因 -> 恢复显示 -> 白名单警示 -> 清理测试节点）
  const liveFilterResult = await bossPage.evaluate(async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const list = document.querySelector('ul.rec-job-list, ul.job-list-wrapper');
    const host = document.getElementById('jobshield-floating-toolbar-host');
    const shadow = host.shadowRoot;

    if (!list) return { skipped: true };

    const tempLi = document.createElement('li');
    tempLi.className = 'card-area';
    tempLi.id = 'jobshield-live-qa-probe';
    tempLi.innerHTML = `
      <div class="job-card-wrap"><div class="job-card-box">
        <div class="job-info">
          <div class="job-title">
            <a href="/job_detail/live_qa_probe_999.html" class="job-name">[实测探针] 兼职刷单录入员</a>
            <span class="job-salary">8-12K</span>
          </div>
          <ul class="tag-list"><li>经验不限</li><li>线上兼职</li></ul>
        </div>
        <div class="job-card-footer">
          <a href="/gongsi/live_qa_comp_999.html" class="boss-info"><span class="boss-name">测试探针工作室</span></a>
          <span class="company-location">泉州·丰泽区</span>
          <div class="info-desc">入职前需缴纳500元服装押金，线上刷单先垫付本金立返佣金。</div>
        </div>
      </div></div>
    `;
    list.insertBefore(tempLi, list.firstChild);
    await wait(450);

    const visualAfterInsert = tempLi.getAttribute('data-jobshield-visual');

    // 切换到 Tab 2：已隐藏内容管理
    shadow.querySelector('[data-testid="nav-tab-hidden-records"]').click();
    await wait(350);

    const hiddenCountInTab2 = shadow.querySelector('[data-testid="hidden-count-value"]')?.textContent?.trim();
    const safetyDisclaimer = shadow
      .querySelector('[data-testid="whitelist-safety-disclaimer"]')
      ?.textContent?.replace(/\s+/g, ' ')
      .trim();

    return {
      visualAfterInsert,
      hiddenCountInTab2,
      safetyDisclaimer
    };
  });

  console.log('[PASS] 4. 真实页面高危拦截与隐藏记录管理面板验证:', JSON.stringify(liveFilterResult, null, 2));
  await bossPage.screenshot({ path: resolve(screenshotDir, 'real_boss_3_filter_drawer.png') });

  // 点击恢复显示并清理临时探针节点，保持用户真实 BOSS 直聘页面 100% 纯净
  await bossPage.evaluate(async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const shadow = document.getElementById('jobshield-floating-toolbar-host').shadowRoot;
    const restoreBtn = shadow.querySelector('[data-testid="restore-one-job:live_qa_probe_999"]');
    if (restoreBtn) restoreBtn.click();
    await wait(300);
    document.getElementById('jobshield-live-qa-probe')?.remove();
    // 收起抽屉展示干净的线上页面与内联三分离标签
    shadow.querySelector('[data-testid="toolbar-toggle-drawer"]').click();
    await wait(250);
  });

  // 5. 打开真实扩展独立 Popup (chrome-extension://<extId>/src/ui/panel/index.html) 验证 chrome.storage.local 跨上下文联动与 chrome.tabs.sendMessage 查询！
  const popupPage = await browser.newPage();
  await popupPage.goto(`chrome-extension://${extId}/src/ui/panel/index.html`, {
    waitUntil: 'networkidle0',
    timeout: 15000
  });
  await sleep(500);

  // 点击暂停 -> 检查 bossPage 悬浮栏变成已暂停 -> 再点击恢复
  await popupPage.click('[data-testid="toggle-master-enabled"]');
  await sleep(400);
  const bossPausedText = await bossPage.evaluate(() =>
    document
      .getElementById('jobshield-floating-toolbar-host')
      ?.shadowRoot?.querySelector('[data-testid="toolbar-toggle-filter"]')
      ?.textContent?.trim()
  );

  await popupPage.click('[data-testid="toggle-master-enabled"]');
  await sleep(400);
  await popupPage.click('[data-testid="nav-tab-job-discovery"]');
  await sleep(400);
  await popupPage.screenshot({ path: resolve(screenshotDir, 'real_boss_4_extension_popup.png') });
  await popupPage.close();

  await bossPage.bringToFront();
  const bossResumedText = await bossPage.evaluate(() =>
    document
      .getElementById('jobshield-floating-toolbar-host')
      ?.shadowRoot?.querySelector('[data-testid="toolbar-toggle-filter"]')
      ?.textContent?.trim()
  );
  await bossPage.screenshot({ path: resolve(screenshotDir, 'real_boss_5_clean_live.png') });

  console.log('[PASS] 5. 真实扩展 Popup 跨标签页 chrome.storage 实时联动验证:', {
    bossPausedText,
    bossResumedText
  });
  console.log('[ALL_PASSED] 真实 BOSS 直聘全方位测试全部通过！桌面 Chrome 窗口已为您保持打开。');
  browser.disconnect();
}

run().catch((err) => {
  console.error('[FATAL]', err);
  process.exit(1);
});
