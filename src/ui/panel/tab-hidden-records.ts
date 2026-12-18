import {uiError} from '../../core/diagnostics';
import { formatContentTypeLabel } from '../../core/dom/identity-extractor';
import { LocalStore } from '../../core/storage/local-store';
import { RestoreController } from '../../features/filtering/restore-controller';
import { WhitelistManager } from '../../features/filtering/whitelist';

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * UI 功能区 2：已隐藏内容与白名单管理面板
 * 支持：查看隐藏数量与拦截原因、单条恢复、勾选批量恢复、招聘者白名单管理及非安全认证警示
 */
export function renderHiddenRecordsTab(
  container: HTMLElement,
  _store: LocalStore,
  restoreController: RestoreController,
  whitelistManager: WhitelistManager
): void {
  const doc = container.ownerDocument ?? document;
  const activeRecords = restoreController.getActiveHiddenRecords();
  const whitelistEntries = whitelistManager.listEntries();
  const selectedIds = new Set<string>();

  container.innerHTML = '';

  // 1. 已隐藏内容汇总与批量操作区
  const summaryCard = doc.createElement('section');
  summaryCard.className = 'js-card';

  const headerRow = doc.createElement('div');
  headerRow.className = 'js-row-between';

  const countBox = doc.createElement('div');
  countBox.innerHTML = `
    <div class="js-section-title">
      当前已拦截隐藏/折叠内容：<span data-testid="hidden-count-value">${activeRecords.length}</span> 条
    </div>
    <div class="js-hint">原始 DOM 数据均完整保留，您随时可以查看拦截原因、单条或批量恢复显示。</div>
  `;
  headerRow.appendChild(countBox);

  const batchControls = doc.createElement('div');
  batchControls.className = 'js-inline-actions';

  const selectAllBtn = doc.createElement('button');
  selectAllBtn.type = 'button';
  selectAllBtn.className = 'js-secondary-btn';
  selectAllBtn.setAttribute('data-testid', 'select-all-hidden');
  selectAllBtn.textContent = '全选';
  selectAllBtn.disabled = activeRecords.length === 0;

  const batchRestoreBtn = doc.createElement('button');
  batchRestoreBtn.type = 'button';
  batchRestoreBtn.className = 'js-primary-btn';
  batchRestoreBtn.setAttribute('data-testid', 'batch-restore-btn');
  batchRestoreBtn.textContent = '批量恢复选定内容';
  batchRestoreBtn.disabled = activeRecords.length === 0;

  batchControls.appendChild(selectAllBtn);
  batchControls.appendChild(batchRestoreBtn);
  headerRow.appendChild(batchControls);
  summaryCard.appendChild(headerRow);

  const recordListEl = doc.createElement('div');
  recordListEl.className = 'js-record-list';

  if (activeRecords.length === 0) {
    const emptyEl = doc.createElement('div');
    emptyEl.className = 'js-empty';
    emptyEl.setAttribute('data-testid', 'hidden-empty-state');
    emptyEl.textContent = '当前没有处于隐藏或折叠状态的招聘内容。';
    recordListEl.appendChild(emptyEl);
  } else {
    const checkboxes: HTMLInputElement[] = [];

    for (const rec of activeRecords) {
      const itemEl = doc.createElement('div');
      itemEl.className = 'js-record-item';
      itemEl.setAttribute('data-record-id', rec.contentId);

      const checkLabel = doc.createElement('label');
      checkLabel.className = 'js-record-check';
      const cb = doc.createElement('input');
      cb.type = 'checkbox';
      cb.value = rec.contentId;
      cb.setAttribute('data-testid', `select-record-${rec.contentId}`);
      cb.addEventListener('change', () => {
        if (cb.checked) selectedIds.add(rec.contentId);
        else selectedIds.delete(rec.contentId);
      });
      checkboxes.push(cb);
      checkLabel.appendChild(cb);

      const body = doc.createElement('div');
      body.className = 'js-record-body';
      const timeStr = new Date(rec.hiddenAt).toLocaleTimeString('zh-CN', { hour12: false });
      const actionLabel = rec.action === 'BLOCK' ? 'BLOCK 自动隐藏' : 'COLLAPSE 自动折叠';
      body.innerHTML = `
        <div class="js-item-title">
          [${escapeHtml(actionLabel)}] [${escapeHtml(formatContentTypeLabel(rec.contentType))}]
          ${escapeHtml(rec.titleSummary)}
        </div>
        <div class="js-hint">
          拦截原因：${escapeHtml(rec.reason)}
        </div>
        <div class="js-hint">
          四维独立评分 — 诈骗:${rec.scores.fraudScore} | 骚扰:${rec.scores.harassmentScore} | 岗位异常:${rec.scores.jobAnomalyScore} | 隐私:${rec.scores.privacyScore} · 时间 ${escapeHtml(timeStr)}
        </div>
      `;

      const rowActions = doc.createElement('div');
      rowActions.className = 'js-inline-actions';

      const restoreOneBtn = doc.createElement('button');
      restoreOneBtn.type = 'button';
      restoreOneBtn.className = 'js-secondary-btn';
      restoreOneBtn.setAttribute('data-testid', `restore-one-${rec.contentId}`);
      restoreOneBtn.textContent = '恢复显示';
      restoreOneBtn.addEventListener('click', () => {
        void restoreController.restoreSingle(rec.contentId).catch(uiError);
      });
      rowActions.appendChild(restoreOneBtn);

      if (rec.recruiterId) {
        const wlBtn = doc.createElement('button');
        wlBtn.type = 'button';
        wlBtn.className = 'js-secondary-btn';
        wlBtn.setAttribute('data-testid', `whitelist-recruiter-${rec.contentId}`);
        wlBtn.textContent = '招聘者白名单';
        wlBtn.addEventListener('click', () => {
          const label = rec.recruiterName || rec.companyName || rec.recruiterId!;
          void restoreController.whitelistRecruiterAndRestore(rec.recruiterId!, label).catch(uiError);
        });
        rowActions.appendChild(wlBtn);
      }

      itemEl.appendChild(checkLabel);
      itemEl.appendChild(body);
      itemEl.appendChild(rowActions);
      recordListEl.appendChild(itemEl);
    }

    selectAllBtn.addEventListener('click', () => {
      const shouldSelectAll = checkboxes.some((c) => !c.checked);
      checkboxes.forEach((c) => {
        c.checked = shouldSelectAll;
        if (shouldSelectAll) selectedIds.add(c.value);
        else selectedIds.delete(c.value);
      });
    });

    batchRestoreBtn.addEventListener('click', () => {
      if (selectedIds.size > 0) {
        void restoreController.restoreBatch(Array.from(selectedIds)).catch(uiError);
      }
    });
  }

  summaryCard.appendChild(recordListEl);
  container.appendChild(summaryCard);

  // 2. 白名单管理区（带强安全提示：白名单不代表安全认证）
  const wlCard = doc.createElement('section');
  wlCard.className = 'js-card';
  wlCard.innerHTML = `
    <div class="js-section-title">招聘者白名单管理（共 ${whitelistEntries.length} 项）</div>
    <div class="js-safety-banner" data-testid="whitelist-safety-disclaimer">
      ⚠️ 安全提醒：${escapeHtml(whitelistManager.getSafetyDisclaimer())}
    </div>
  `;

  const wlList = doc.createElement('div');
  wlList.className = 'js-rule-list';

  if (whitelistEntries.length === 0) {
    const emptyWl = doc.createElement('div');
    emptyWl.className = 'js-empty';
    emptyWl.textContent = '暂未设置任何招聘者白名单。';
    wlList.appendChild(emptyWl);
  } else {
    for (const entry of whitelistEntries) {
      const row = doc.createElement('div');
      row.className = 'js-rule-item';
      row.setAttribute('data-whitelist-id', entry.targetId);

      const info = doc.createElement('div');
      info.innerHTML = `
        <div class="js-item-title">${escapeHtml(entry.label)}（${entry.targetType === 'recruiter' ? '招聘者' : '内容'}）</div>
        <div class="js-hint">标识：${escapeHtml(entry.targetId)} · 仅跳过普通过滤，非平台安全认证</div>
      `;

      const removeBtn = doc.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'js-secondary-btn';
      removeBtn.setAttribute('data-testid', `remove-whitelist-${entry.targetId}`);
      removeBtn.textContent = '移除白名单';
      removeBtn.addEventListener('click', () => {
        void whitelistManager.remove(entry.targetId).catch(uiError);
      });

      row.appendChild(info);
      row.appendChild(removeBtn);
      wlList.appendChild(row);
    }
  }

  wlCard.appendChild(wlList);
  container.appendChild(wlCard);
}
