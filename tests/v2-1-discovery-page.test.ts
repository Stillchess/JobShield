import { beforeEach, describe, expect, it } from 'vitest';
import { JobShieldRuntime } from '../src/content/index';
import { LocalStore } from '../src/core/storage/local-store';
import { TOOLBAR_HOST_ID } from '../src/ui/content/page-toolbar';

function buildBossJobCardsHtml(count: number, prefix = 'job2026'): string {
  const items: string[] = [];
  for (let i = 1; i <= count; i++) {
    const isMediaMatch = i % 5 === 0;
    const isScam = i === 14;
    const title = isScam
      ? `兼职录入刷单员 #${i}`
      : isMediaMatch
        ? `新媒体运营专员 #${i}（全职）`
        : `行政文员 #${i}`;
    const salary = isMediaMatch ? '4.5-6.5K' : '3-5K';
    const city = isMediaMatch ? '泉州·丰泽区' : '厦门·湖里区';
    const desc = isScam
      ? '办理入职需先交500元设备保证金，刷单垫资返佣。'
      : isMediaMatch
        ? '负责抖音短视频策划、内容运营与日常视频剪辑，周末双休五险一金。'
        : '负责日常文档整理与考勤统计。';
    items.push(`
      <li class="card-area" id="card-${prefix}-${i}" data-encrypt-jobid="${prefix}_${i}">
        <div class="job-card-wrap">
          <div class="job-card-box" data-card-index="${i}">
            <div class="job-info">
              <div class="job-title">
                <a href="/job_detail/${prefix}_${i}.html" target="_blank" class="job-name">${title}</a>
                <span class="job-salary">${salary}</span>
              </div>
              <ul class="tag-list">
                <li>在校/应届</li><li>大专</li><li>${isMediaMatch ? '短视频' : '办公软件'}</li>
              </ul>
            </div>
            <div class="job-card-footer">
              <a href="/gongsi/comp_${i}.html" class="boss-info"><span class="boss-name">海丝企业 #${i}</span></a>
              <span class="company-location">${city}</span>
              <div class="info-desc">${desc}</div>
            </div>
          </div>
        </div>
      </li>
    `);
  }
  return items.join('\n');
}

describe('JobShield 2.1 Page Integration Tests: 30岗零点击自动渲染、增量更新、重渲染重绑、原生详情定位与立即沟通', () => {
  beforeEach(() => {
    document.head.innerHTML = '';
    document.body.innerHTML = '';
    window.history.replaceState({}, '', '/web/geek/jobs?city=101230500');
  });

  it('打开含 30 个真实岗位的 BOSS 页面：右侧发现中心无需任何手动点击自动展开显示全部 30 条结果，且悬浮栏显示 v1.0.2', async () => {
    document.body.innerHTML = `
      <div class="job-search-wrapper">
        <input class="ipt-search" type="text" placeholder="搜索职位、公司" />
        <button type="button" class="btn-search">搜索</button>
      </div>
      <div class="page-jobs-main">
        <ul class="rec-job-list" id="boss-30-list">
          ${buildBossJobCardsHtml(30)}
        </ul>
        <div class="job-detail-box" id="boss-right-detail" data-encrypt-jobid="job2026_1">
          <div class="job-detail-header">
            <div class="job-detail-info"><span class="job-name">行政文员 #1</span></div>
            <button type="button" class="btn-startchat" id="boss-native-chat-btn">立即沟通</button>
          </div>
          <a id="detail-link" href="/job_detail/job2026_1.html">详情</a>
          <div class="job-detail-body">岗位职责说明内容，全程正规直招不收任何费用。</div>
        </div>
      </div>
    `;

    // 绑定仿真 BOSS 分栏原生点击联动：点击左侧任一 .job-card-box 切换右侧 .job-detail-box
    const wireNativeSplitPaneSelection = () => {
      document.querySelectorAll<HTMLElement>('.job-card-box').forEach((box) => {
        box.addEventListener('click', () => {
          const li = box.closest('li.card-area')!;
          const jobId = li.getAttribute('data-encrypt-jobid')!;
          const title = li.querySelector('.job-name')!.textContent!;
          const detail = document.getElementById('boss-right-detail')!;
          detail.setAttribute('data-encrypt-jobid', jobId);
          detail.querySelector('.job-name')!.textContent = title;
          detail.querySelector<HTMLAnchorElement>('#detail-link')!.href = `/job_detail/${jobId}.html`;
        });
      });
    };
    wireNativeSplitPaneSelection();

    const store = new LocalStore();
    const runtime = new JobShieldRuntime({
      doc: document,
      store,
      mountToolbar: true,
      observeMutations: true
    });
    await runtime.start();
    await new Promise((r) => setTimeout(r, 25));

    const shadow = document.getElementById(TOOLBAR_HOST_ID)!.shadowRoot!;
    const drawer = shadow.querySelector<HTMLElement>('[data-testid="inpage-drawer"]')!;

    // 1. 悬浮工具栏显示 v1.0.2，且右侧发现中心在未进行任何人工点击的情况下自动展开渲染全部 30 条岗位！
    expect(shadow.querySelector('[data-testid="toolbar-version-badge"]')?.textContent).toBe('v1.0.2');
    expect(drawer.classList.contains('js-drawer-hidden')).toBe(false);
    expect(shadow.querySelector('[data-testid="discovery-count-value"]')?.textContent).toBe('30');
    expect(shadow.querySelectorAll('.js-discovery-card')).toHaveLength(30);

    // 2. 保存求职偏好后，全部 30 个岗位自动重新评分并展示搜索辅助确认卡
    await store.updateUserPreferences({
      targetRoles: ['新媒体运营'],
      expectedCities: ['泉州', '福州'],
      expectedSalaryMin: 4,
      expectedSalaryMax: 7,
      focusKeywords: ['短视频']
    });
    await new Promise((r) => setTimeout(r, 30));

    const highMatchPill = shadow.querySelector('[data-testid="cat-filter-high_match"]')!;
    expect(highMatchPill.textContent).toContain('高匹配 (6)');

    // 3. 动态滚动新增 5 个岗位（含 1 个重复 ID 卡片）-> 自动增量分析更新为 35 条（重复卡片被去重），新发现分类显示 5 条
    const listEl = document.getElementById('boss-30-list')!;
    listEl.insertAdjacentHTML(
      'beforeend',
      buildBossJobCardsHtml(5, 'moreBatch') +
        `<li class="card-area" data-encrypt-jobid="job2026_5"><div class="job-card-box"><a class="job-name" href="/job_detail/job2026_5.html">新媒体运营专员 #5（全职）</a></div></li>`
    );
    wireNativeSplitPaneSelection();
    await new Promise((r) => setTimeout(r, 200));

    expect(shadow.querySelector('[data-testid="discovery-count-value"]')?.textContent).toBe('35');
    expect(shadow.querySelector('[data-testid="cat-filter-new_only"]')?.textContent).toContain(
      '新发现 (5)'
    );

    // 4. 点击发现中心里的第 20 号推荐岗位（绝非第 1 个岗位！）-> 精准切换右侧 BOSS 原生职位详情，再点击 BOSS 原生“立即沟通”
    const targetCardInDrawer = shadow.querySelector<HTMLElement>(
      '.js-discovery-card[data-job-id="job:job2026_20"]'
    )!;
    targetCardInDrawer
      .querySelector<HTMLButtonElement>('[data-action="locate-native-job"]')!
      .click();
    await new Promise((r) => setTimeout(r, 20));

    const nativeLi20 = document.getElementById('card-job2026-20')!;
    expect(nativeLi20.getAttribute('data-jobshield-active-target')).toBe('true');
    expect(
      document.querySelector('#boss-right-detail .job-name')?.textContent
    ).toBe('新媒体运营专员 #20（全职）');

    // 用户点击右侧详情区的 BOSS 原生“立即沟通”按钮 -> 本地状态自动记为 contacted（已沟通）
    let bossNativeChatTriggered = 0;
    document.getElementById('boss-native-chat-btn')!.addEventListener('click', () => {
      bossNativeChatTriggered++;
    });
    document.getElementById('boss-native-chat-btn')!.click();
    await new Promise((r) => setTimeout(r, 25));

    expect(bossNativeChatTriggered).toBe(1);
    expect(runtime.discoveryStore.getRecord('job:job2026_20')?.status).toBe('contacted');

    // 5. 模拟框架重渲染整个列表 DOM（销毁旧节点，重建同 ID 新节点）-> 自动恢复新节点关联且保留 contacted 状态！
    listEl.innerHTML = buildBossJobCardsHtml(30);
    wireNativeSplitPaneSelection();
    await runtime.scanAndApply();

    const reboundEl = runtime.discoveryStore.resolveLiveElement('job:job2026_20', document);
    expect(reboundEl).not.toBeNull();
    expect(reboundEl).not.toBe(nativeLi20);
    expect(runtime.discoveryStore.getRecord('job:job2026_20')?.status).toBe('contacted');

    // 6. 用户点击“[应用到 BOSS 搜索]”确认按钮 -> 自动填入页面可见搜索框并触发原生搜索按钮
    let nativeSearchClicked = 0;
    document.querySelector('.btn-search')!.addEventListener('click', () => {
      nativeSearchClicked++;
    });
    shadow.querySelector<HTMLButtonElement>('[data-testid="apply-boss-search-btn"]')!.click();
    await new Promise((r) => setTimeout(r, 20));
    expect(document.querySelector<HTMLInputElement>('.ipt-search')!.value).toBe('新媒体运营');
    expect(nativeSearchClicked).toBe(1);

    // 7. 模拟 SPA 路由切换到聊天页 /web/geek/chat -> 旧页面 30 条岗位彻底清理，显示聊天页不支持提示
    window.history.pushState({}, '', '/web/geek/chat');
    document.body.innerHTML = `<div class="chat-conversation"></div>`;
    window.dispatchEvent(new PopStateEvent('popstate'));
    await new Promise((r) => setTimeout(r, 180));

    expect(runtime.getDiscoverySnapshot().totalCount).toBe(0);
    expect(runtime.getDiscoverySnapshot().lifecycle).toBe('unsupported');
    expect(shadow.querySelector('[data-testid="discovery-unsupported-notice"]')).not.toBeNull();

    runtime.stop();
  });
});
