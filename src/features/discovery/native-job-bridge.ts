import { DiscoverySessionStore } from './discovery-store';

export type JobActivationAction = 'locate_or_open' | 'open_detail_url';

export type JobActivationMode =
  | 'split_pane_card'
  | 'card_scroll_and_link'
  | 'detail_url'
  | 'unavailable';

export interface JobActivationResult {
  ok: boolean;
  jobId: string;
  mode: JobActivationMode;
  detailVerified: boolean;
  detailUrl: string | null;
  message: string;
}

const ACTIVE_TARGET_ATTR = 'data-jobshield-active-target';

export function isValidBossJobDetailUrl(url: string | null | undefined): url is string {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return false;
    }
    return (
      /\/job_detail\/[a-zA-Z0-9~._-]+\.html/.test(parsed.pathname) ||
      parsed.pathname.startsWith('/web/geek/job')
    );
  } catch {
    return false;
  }
}

function clearActiveTargetHighlights(doc: Document): void {
  doc.querySelectorAll<HTMLElement>(`[${ACTIVE_TARGET_ATTR}="true"]`).forEach((el) => {
    el.removeAttribute(ACTIVE_TARGET_ATTR);
  });
}

const DETAIL_ID_IN_HREF_RE = /\/job_detail\/([a-zA-Z0-9~._-]+)\.html/;

function extractExactDetailJobId(detailContainer: HTMLElement): string | null {
  const attr =
    detailContainer.getAttribute('data-encrypt-jobid')?.trim() ||
    detailContainer.getAttribute('data-jobid')?.trim();
  if (attr) return attr;

  const anchors = detailContainer.querySelectorAll<HTMLAnchorElement>('a[href*="/job_detail/"]');
  for (const a of Array.from(anchors)) {
    const m = DETAIL_ID_IN_HREF_RE.exec(a.getAttribute('href') ?? '');
    if (m?.[1]) return m[1].trim();
  }
  return null;
}

function checkSplitPaneMatchesTarget(
  detailContainer: HTMLElement,
  jobId: string,
  expectedTitle: string
): boolean {
  const rawId = jobId.startsWith('job:') ? jobId.slice(4) : jobId;
  const paneExactId = extractExactDetailJobId(detailContainer);

  if (paneExactId && rawId && !rawId.startsWith('ephemeral:')) {
    return paneExactId === rawId;
  }

  const detailTitle =
    detailContainer
      .querySelector('.job-detail-info .job-name, .job-detail-header .job-name, .job-name, h1')
      ?.textContent?.trim() ?? '';
  if (detailTitle && expectedTitle && detailTitle === expectedTitle) {
    return true;
  }
  return false;
}

/**
 * 在用户点击发现中心岗位时，定位并激活对应的真实 BOSS 原生职位：
 * 1. 绝不只修改插件内部选中态，绝不点击第 1 个岗位冒充目标岗位，绝不伪造职位链接
 * 2. 若页面存在分栏详情（.job-detail-box）且目标原生卡片存活：平滑滚动定位、视觉聚焦，并在同步用户手势中触发原生卡片切换右侧职位详情，使用户可直接点击 BOSS 原生“立即沟通”
 * 3. 若用户显式选择打开详情页，或当前页面无分栏详情区 / 原卡片已滚出卸载但存在真实 detailUrl：打开真实职位详情链接
 * 4. 若原岗位已从页面移除且无真实 detailUrl：明确标记 unavailable 并向用户返回可解释提示
 */
export function activateDiscoveredJobInPage(
  doc: Document,
  discoveryStore: DiscoverySessionStore,
  jobId: string,
  options?: {
    action?: JobActivationAction;
    openUrl?: (url: string) => void;
  }
): JobActivationResult {
  const record = discoveryStore.getRecord(jobId);
  if (!record) {
    return {
      ok: false,
      jobId,
      mode: 'unavailable',
      detailVerified: false,
      detailUrl: null,
      message: '未找到该岗位记录，页面可能已切换或刷新，请重新查看最新发现列表。'
    };
  }

  const action = options?.action ?? 'locate_or_open';
  const validUrl = isValidBossJobDetailUrl(record.detailUrl) ? record.detailUrl : null;
  const win = doc.defaultView;
  const openUrlFn =
    options?.openUrl ??
    ((url: string) => {
      win?.open(url, '_blank', 'noopener,noreferrer');
    });

  // 用户主动点击“打开职位详情页”
  if (action === 'open_detail_url') {
    if (validUrl) {
      openUrlFn(validUrl);
      if (record.status !== 'contacted' && record.status !== 'saved') {
        discoveryStore.markJobStatus(jobId, 'viewed');
      }
      return {
        ok: true,
        jobId,
        mode: 'detail_url',
        detailVerified: true,
        detailUrl: validUrl,
        message: `已打开「${record.title}」的 BOSS 原生职位详情页，可在详情页直接使用立即沟通。`
      };
    }
  }

  const liveCard = discoveryStore.resolveLiveElement(jobId, doc);

  if (liveCard && liveCard.isConnected) {
    // 二次校验：确认当前 DOM 节点的关联键与目标 jobId 严格一致，绝不误点其他卡片
    const cardKey = liveCard.getAttribute('data-jobshield-job-key');
    if (cardKey && cardKey !== jobId) {
      return {
        ok: false,
        jobId,
        mode: 'unavailable',
        detailVerified: false,
        detailUrl: validUrl,
        message: '原岗位节点已在页面重排中变更，请点击“打开详情页”或刷新列表后重试。'
      };
    }

    clearActiveTargetHighlights(doc);
    liveCard.setAttribute(ACTIVE_TARGET_ATTR, 'true');

    if (typeof liveCard.scrollIntoView === 'function') {
      try {
        liveCard.scrollIntoView({ behavior: 'smooth', block: 'center' });
      } catch {
        liveCard.scrollIntoView();
      }
    }

    const detailPane = doc.querySelector<HTMLElement>(
      '.job-detail-box, .job-detail-section, [data-jobshield-role="job-detail"]'
    );

    if (detailPane) {
      // 分栏列表+右侧详情联动模式：优先从最内层非链接内容容器 (.job-info -> .job-card-box -> .job-card-wrap -> li) 触发冒泡点击，
      // 确保事件沿完整卡片祖先链向上冒泡命中平台绑定的监听器，同时避免误触 <a target="_blank"> 强跳新窗口
      const clickTarget =
        liveCard.querySelector<HTMLElement>('.job-info') ??
        liveCard.querySelector<HTMLElement>('.job-card-body') ??
        liveCard.querySelector<HTMLElement>('.job-card-box') ??
        liveCard.querySelector<HTMLElement>('.job-card-wrap') ??
        liveCard;
      clickTarget.click();

      let verified = checkSplitPaneMatchesTarget(detailPane, jobId, record.title);
      if (!verified) {
        // 兼容部分页面将切换详情事件绑定在不含 _blank 的标题节点上
        const titleAnchor = liveCard.querySelector<HTMLAnchorElement>('a.job-name, .job-title a');
        if (titleAnchor && titleAnchor.getAttribute('target') !== '_blank') {
          const preventNav = (ev: MouseEvent) => ev.preventDefault();
          titleAnchor.addEventListener('click', preventNav, { once: true });
          titleAnchor.click();
          verified = checkSplitPaneMatchesTarget(detailPane, jobId, record.title);
        }
      }

      if (record.status !== 'contacted' && record.status !== 'saved') {
        discoveryStore.markJobStatus(jobId, 'viewed');
      }

      return {
        ok: true,
        jobId,
        mode: 'split_pane_card',
        detailVerified: verified,
        detailUrl: validUrl,
        message: verified
          ? `已定位并切换右侧 BOSS 原生详情至「${record.title}」，请直接点击页面原生「立即沟通」或「感兴趣」。`
          : `已滚动高亮页面中的「${record.title}」原生卡片${validUrl ? '（也可点击“新窗口详情”直接打开详情页沟通）' : '，请在高亮卡片上点击查看详情与沟通'}。`
      };
    }

    // 非分栏页面（例如城市首页三列精选职位卡片）：已定位高亮原卡片，若存在真实职位详情 URL 同时支持直接打开真实详情页
    if (record.status !== 'contacted' && record.status !== 'saved') {
      discoveryStore.markJobStatus(jobId, 'viewed');
    }

    if (validUrl) {
      openUrlFn(validUrl);
      return {
        ok: true,
        jobId,
        mode: 'card_scroll_and_link',
        detailVerified: true,
        detailUrl: validUrl,
        message: `已定位原卡片并打开「${record.title}」的真实职位详情页，可在详情页点击 BOSS 原生「立即沟通」。`
      };
    }

    return {
      ok: true,
      jobId,
      mode: 'card_scroll_and_link',
      detailVerified: false,
      detailUrl: null,
      message: `已在页面中高亮定位「${record.title}」原生岗位卡片，请直接点击该原生卡片查看详情与沟通。`
    };
  }

  // 原生卡片已不在当前 DOM（例如虚拟列表卸载），但保留了真实有效的职位详情链接 -> 优先通过真实 URL 打开
  if (validUrl) {
    openUrlFn(validUrl);
    if (record.status !== 'contacted' && record.status !== 'saved') {
      discoveryStore.markJobStatus(jobId, 'viewed');
    }
    return {
      ok: true,
      jobId,
      mode: 'detail_url',
      detailVerified: true,
      detailUrl: validUrl,
      message: `原列表卡片已滚动卸载，已通过真实职位链接为您打开「${record.title}」详情页。`
    };
  }

  // 既无存活原生卡片又无有效真实链接 -> 明确标记 unavailable，绝不点击错误岗位！
  discoveryStore.markJobStatus(jobId, 'unavailable');
  return {
    ok: false,
    jobId,
    mode: 'unavailable',
    detailVerified: false,
    detailUrl: null,
    message: `岗位「${record.title}」在当前页面中已失效或被刷新移除，无法安全定位，请刷新页面重新发现。`
  };
}

/**
 * 被动监听用户在 BOSS 原生页面上主动点击“立即沟通”或“收藏/感兴趣”按钮：
 * - 绝不自动触发任何沟通、打招呼或收藏请求
 * - 仅在用户本人点击原生按钮后，将对应已发现岗位的本地求职进度更新为 contacted / saved
 */
export function observeNativeBossJobActions(
  doc: Document,
  discoveryStore: DiscoverySessionStore
): () => void {
  const onNativeClick = (event: MouseEvent) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    // 忽略插件自身 UI 宿主内的点击
    if (
      target.closest(
        '#jobshield-floating-toolbar-host, [data-jobshield-host], [data-jobshield-discovery-host]'
      )
    ) {
      return;
    }

    const chatBtn = target.closest(
      '.btn-startchat, .op-btn-chat, a[ka*="job_chat"], button[data-boss-native="chat"]'
    );
    const saveBtn = !chatBtn
      ? target.closest(
          '.op-btn-like, .btn-like, a[ka*="job_like"], button[data-boss-native="save"]'
        )
      : null;

    if (!chatBtn && !saveBtn) return;

    const nextStatus = chatBtn ? 'contacted' : 'saved';

    // 1. 若原生按钮位于某张岗位卡片内部
    const cardHost = target.closest<HTMLElement>('[data-jobshield-job-key]');
    const cardKey = cardHost?.getAttribute('data-jobshield-job-key');
    if (cardKey) {
      discoveryStore.markJobStatus(cardKey, nextStatus);
      return;
    }

    // 2. 若原生按钮位于右侧分栏详情区 (.job-detail-box / .job-detail-section)
    const detailPane = target.closest<HTMLElement>(
      '.job-detail-box, .job-detail-section, [data-jobshield-role="job-detail"]'
    );
    if (detailPane) {
      const snapshot = discoveryStore.getSnapshot();
      const matched = snapshot.jobs.find((j) =>
        checkSplitPaneMatchesTarget(detailPane, j.id, j.title)
      );
      if (matched) {
        discoveryStore.markJobStatus(matched.id, nextStatus);
      }
    }
  };

  doc.addEventListener('click', onNativeClick, true);
  return () => {
    doc.removeEventListener('click', onNativeClick, true);
  };
}
