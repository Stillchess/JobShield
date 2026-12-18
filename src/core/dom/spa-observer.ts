import {record} from '../diagnostics';
import { JOB_CARD_SELECTORS } from './boss-adapter';

const RECRUITMENT_READY_SELECTOR = [
  JOB_CARD_SELECTORS,
  '.job-detail-section',
  '.job-detail-box',
  '.chat-conversation'
].join(', ');

export interface WaitForContentOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
}

/**
 * 轻量 MV3 动态 SPA 首屏节点就绪等待器（设计理念参考 MIT 许可的 mv3-wait-for-element，零第三方依赖）：
 * - 若目标招聘容器已存在则立即同步返回 true
 * - 否则挂载受超时保护的局部 MutationObserver，一旦首批异步卡片挂载或超时即刻断开，绝不泄漏观察器
 */
export function waitForRecruitmentDomReady(
  doc: Document,
  options?: WaitForContentOptions
): Promise<boolean> {
  if (doc.querySelector(RECRUITMENT_READY_SELECTOR)) {
    return Promise.resolve(true);
  }

  const timeoutMs = options?.timeoutMs ?? 1500;
  const observeRoot = doc.body ?? doc.documentElement;
  if (options?.signal?.aborted || !observeRoot || timeoutMs <= 0) {
    return Promise.resolve(false);
  }

  return new Promise<boolean>((resolve) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const finish = (found: boolean, obs: MutationObserver) => {
      if (settled) return;
      settled = true;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      obs.disconnect();
      options?.signal?.removeEventListener('abort', cancel);
      record('observer','unbind','ready');
      resolve(found);
    };

    const observer = new MutationObserver(() => {
      if (doc.querySelector(RECRUITMENT_READY_SELECTOR)) {
        finish(true, observer);
      }
    });

    const cancel=()=>finish(false,observer);
    options?.signal?.addEventListener('abort',cancel,{once:true});
    record('observer','bind','ready');
    observer.observe(observeRoot, {
      childList: true,
      subtree: true
    });

    timer = setTimeout(() => {
      finish(Boolean(doc.querySelector(RECRUITMENT_READY_SELECTOR)), observer);
    }, timeoutMs);
  });
}
