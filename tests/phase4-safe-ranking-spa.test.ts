import { beforeEach, describe, expect, it } from 'vitest';
import { JobShieldRuntime } from '../src/content/index';
import { waitForRecruitmentDomReady } from '../src/core/dom/spa-observer';
import { LocalStore } from '../src/core/storage/local-store';

describe('JobShield 2.0 Phase 4-6: 列表排序安全性、前置/尾部哨兵保护、幂等更新与动态 SPA 生命周期', () => {
  beforeEach(() => {
    document.head.innerHTML = '';
    document.body.innerHTML = '';
  });

  it('列表内含前置提示节点与尾部“加载更多”哨兵节点时：排序保持头尾锚定不乱序、不把 BLOCK 岗位排到前面，且恢复原始顺序零残留', async () => {
    document.body.innerHTML = `
      <header id="boss-header">顶部全局导航</header>
      <ul class="rec-job-list" id="job-ul">
        <li class="list-tip-banner" id="top-tip">为您推荐以下职位</li>
        <li class="card-area" id="c-low">
          <a href="/job_detail/c_low.html" class="job-name">行政助理</a>
          <span class="job-salary">5-7K</span>
          <span class="company-location">北京</span>
        </li>
        <li class="card-area" id="c-scam">
          <a href="/job_detail/c_scam.html" class="job-name">资深前端工程师</a>
          <span class="job-salary">28-38K</span>
          <span class="company-location">杭州</span>
          <div class="job-desc">入职前需缴纳600元工服保证金。</div>
        </li>
        <li class="card-area" id="c-high">
          <a href="/job_detail/c_high.html" class="job-name">资深前端工程师</a>
          <span class="job-salary">25-35K</span>
          <span class="company-location">杭州</span>
          <ul class="tag-list"><li>3-5年</li><li>TypeScript</li></ul>
        </li>
        <li class="load-more-sentinel" id="bottom-sentinel">正在加载更多职位...</li>
      </ul>
      <aside id="boss-sidebar">右侧边栏</aside>
    `;

    const store = new LocalStore();
    await store.updateUserPreferences({
      expectedSalaryMin: 20,
      expectedSalaryMax: 36,
      expectedCities: ['杭州'],
      targetRoles: ['前端工程师']
    });
    await store.updateDiscoveryState({ sortMode: 'match_first' });

    const runtime = new JobShieldRuntime({
      doc: document,
      store,
      mountToolbar: false,
      observeMutations: true
    });
    await runtime.start();

    const topTip = document.getElementById('top-tip')!;
    const cLow = document.getElementById('c-low')!;
    const cScam = document.getElementById('c-scam')!;
    const cHigh = document.getElementById('c-high')!;
    const bottomSentinel = document.getElementById('bottom-sentinel')!;

    // 1. 前置提示条 order = -1 保持最顶部；优质岗位 order = 0；低匹配 order = 1；BLOCK 诈骗岗位 order = 2；尾部哨兵 order > 2 保持最底部！
    expect(Number(topTip.style.order)).toBeLessThan(Number(cHigh.style.order));
    expect(cHigh.style.order).toBe('0');
    expect(cLow.style.order).toBe('1');
    expect(cScam.style.order).toBe('2');
    expect(Number(bottomSentinel.style.order)).toBeGreaterThan(Number(cScam.style.order));

    // 页面其他无关元素（header / aside）完全不受影响
    expect(document.getElementById('boss-header')!.getAttribute('style')).toBeNull();
    expect(document.getElementById('boss-sidebar')!.getAttribute('style')).toBeNull();

    // 2. 幂等校验：再次调用 scanAndApply 不会对已排序节点产生任何多余的属性改写
    let attrMutationCount = 0;
    const attrSpy = new MutationObserver((muts) => {
      attrMutationCount += muts.length;
    });
    attrSpy.observe(cHigh, { attributes: true });
    await runtime.scanAndApply();
    attrSpy.disconnect();
    expect(attrMutationCount).toBe(0);

    // 3. 动态滚动新增岗位自动分配递增原始序号并自动并入当前排序
    const appended = document.createElement('li');
    appended.className = 'card-area';
    appended.id = 'c-dyn-mid';
    appended.innerHTML = `
      <a href="/job_detail/c_dyn_mid.html" class="job-name">前端开发工程师</a>
      <span class="job-salary">22-28K</span>
      <span class="company-location">杭州</span>
    `;
    document.getElementById('job-ul')!.insertBefore(appended, bottomSentinel);
    await new Promise((r) => setTimeout(r, 200));

    expect(Number(appended.getAttribute('data-jobshield-orig-order'))).toBe(3);
    expect(Number(appended.style.order)).toBeLessThan(Number(cScam.style.order));

    // 4. 切回平台原始顺序：所有卡片与头尾哨兵节点的 style.order 及父容器 flex 类 100% 清零还原
    await store.updateDiscoveryState({ sortMode: 'platform_default' });
    await new Promise((r) => setTimeout(r, 20));

    for (const el of [topTip, cLow, cScam, cHigh, appended, bottomSentinel]) {
      expect(el.style.order).toBe('');
    }
    expect(
      document.getElementById('job-ul')!.classList.contains('jobshield-flex-sortable-list')
    ).toBe(false);

    runtime.stop();
  });

  it('MV3 动态 SPA 异步首屏节点等待器与路由切换后观察器自动重扫、停止后彻底断开', async () => {
    // 1. 首屏初始为空，80ms 后异步挂载列表容器
    setTimeout(() => {
      const ul = document.createElement('ul');
      ul.className = 'rec-job-list';
      ul.innerHTML = `
        <li class="card-area" id="spa-card-1">
          <a href="/job_detail/spa_1.html" class="job-name">TypeScript 工程师</a>
          <span class="job-salary">20-30K</span>
          <span class="company-location">上海</span>
        </li>
      `;
      document.body.appendChild(ul);
    }, 60);

    const ready = await waitForRecruitmentDomReady(document, { timeoutMs: 500 });
    expect(ready).toBe(true);

    const store = new LocalStore();
    await store.updateUserPreferences({
      expectedCities: ['上海'],
      targetRoles: ['TypeScript']
    });

    const runtime = new JobShieldRuntime({
      doc: document,
      store,
      mountToolbar: false,
      observeMutations: true
    });
    await runtime.start();
    expect(runtime.getLatestAssessments()).toHaveLength(1);
    expect(document.getElementById('spa-card-1')!.getAttribute('data-jobshield-highlight')).toBe(
      'high-match'
    );

    // 2. 模拟 SPA 路由切换（history.pushState + 替换新城市列表节点）
    window.history.pushState({}, '', '/web/geek/jobs?city=101210100&query=fe');
    document.body.innerHTML = `
      <ul class="rec-job-list">
        <li class="card-area" id="spa-card-2">
          <a href="/job_detail/spa_2.html" class="job-name">TypeScript 架构师</a>
          <span class="job-salary">30-45K</span>
          <span class="company-location">上海·徐汇区</span>
        </li>
      </ul>
    `;
    await new Promise((r) => setTimeout(r, 220));
    expect(runtime.getLatestAssessments()[0].candidate.title).toBe('TypeScript 架构师');
    expect(document.getElementById('spa-card-2')!.getAttribute('data-jobshield-highlight')).toBe(
      'high-match'
    );

    // 3. 调用 runtime.stop() 后观察器彻底清理，后续再插入新节点不再触发任何插件处理
    runtime.stop();
    const afterStopLi = document.createElement('li');
    afterStopLi.className = 'card-area';
    afterStopLi.id = 'after-stop-card';
    afterStopLi.innerHTML = `<a href="/job_detail/after_stop.html" class="job-name">兼职刷单员</a><div class="job-desc">入职前需缴纳500元押金</div>`;
    document.querySelector('ul.rec-job-list')!.appendChild(afterStopLi);
    await new Promise((r) => setTimeout(r, 220));
    expect(afterStopLi.hasAttribute('data-jobshield-visual')).toBe(false);
    expect(afterStopLi.hasAttribute('data-jobshield-highlight')).toBe(false);
  });
});
