import { getBuildInfo } from '../../core/build-info';
import {uiError} from '../../core/diagnostics';
import type { RiskCategory } from '../../types/risk';
import { LocalStore } from '../../core/storage/local-store';
import { getAllRuleDefinitions } from '../../features/filtering/filter-settings';

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const CATEGORY_LABELS: Record<RiskCategory, string> = {
  fraud: '高危招聘诈骗（押金/刷单/培训贷/黑灰产）',
  harassment: '骚扰群发与无关营销引流招呼',
  jobAnomaly: '岗位关键信息缺失与异常倒挂',
  privacy: '敏感隐私索取与异常站外导流'
};

/**
 * UI 功能区 1：自动拦截设置面板
 * 清晰展示：自动隐藏总开关状态、Balanced Mode 策略开关、分类独立启停与当前拦截规则忽略管理
 */
export function renderFilterSettingsTab(
  container: HTMLElement,
  store: LocalStore
): void {
  const doc = container.ownerDocument ?? document;
  const settings = store.getFilterSettings();
  const rules = getAllRuleDefinitions();
  const ignoredSet = new Set(settings.ignoredRuleIds);

  container.innerHTML = '';

  // 1. 顶部总状态卡片
  const statusCard = doc.createElement('section');
  statusCard.className = 'js-card';
  statusCard.setAttribute('data-testid', 'filter-status-card');

  const statusHeader = doc.createElement('div');
  statusHeader.className = 'js-row-between';

  const statusInfo = doc.createElement('div');
  const badgeText = settings.enabled ? '自动拦截运行中（Balanced Mode）' : '自动拦截已暂停';
  statusInfo.innerHTML = `
    <div class="js-section-title">
      <span class="js-status-dot ${settings.enabled ? 'active' : 'paused'}"></span>
      <span data-testid="auto-filter-status-text">${badgeText}</span>
    </div>
    <div class="js-hint">默认采用平衡模式（Balanced Mode）：精准拦截明确诈骗，最大程度保护正常岗位可见性，所有计算 100% 在本地完成。</div>
  `;

  const masterToggleBtn = doc.createElement('button');
  masterToggleBtn.type = 'button';
  masterToggleBtn.className = `js-primary-btn ${settings.enabled ? 'danger-outline' : ''}`;
  masterToggleBtn.setAttribute('data-testid', 'toggle-master-enabled');
  masterToggleBtn.textContent = settings.enabled ? '暂停自动拦截' : '恢复自动拦截';
  masterToggleBtn.addEventListener('click', () => {
    void store.updateFilterSettings({ enabled: !settings.enabled }).catch(uiError);
  });

  statusHeader.appendChild(statusInfo);
  statusHeader.appendChild(masterToggleBtn);
  statusCard.appendChild(statusHeader);
  container.appendChild(statusCard);

  // 2. 四级策略控制开关
  const policyCard = doc.createElement('section');
  policyCard.className = 'js-card';
  policyCard.innerHTML = `<div class="js-section-title">处理等级策略控制</div>`;

  const policies: Array<{
    key: 'autoBlockConfirmedScams' | 'autoCollapseHighRisk' | 'showWarnings';
    label: string;
    desc: string;
  }> = [
    {
      key: 'autoBlockConfirmedScams',
      label: 'BLOCK：自动隐藏明确高置信度诈骗',
      desc: '仅在命中直接诈骗证据（收费/刷单垫资/培训贷等）且无否定语境、身份可靠时可恢复隐藏'
    },
    {
      key: 'autoCollapseHighRisk',
      label: 'COLLAPSE：自动折叠多项存疑高风险内容',
      desc: '保留原始 DOM 节点默认折叠，展示风险原因并支持一键展开核实'
    },
    {
      key: 'showWarnings',
      label: 'WARN：显示单点弱风险与异常提醒',
      desc: '不改变原内容布局，仅提示信息残缺、高薪零门槛倒挂或轻度营销倾向'
    }
  ];

  for (const item of policies) {
    const labelEl = doc.createElement('label');
    labelEl.className = 'js-switch-row';

    const checkbox = doc.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.checked = settings[item.key];
    checkbox.setAttribute('data-testid', `policy-${item.key}`);
    checkbox.addEventListener('change', () => {
      void store.updateFilterSettings({ [item.key]: checkbox.checked }).catch(uiError);
    });

    const textBox = doc.createElement('div');
    textBox.innerHTML = `<div class="js-item-title">${item.label}</div><div class="js-hint">${item.desc}</div>`;

    labelEl.appendChild(checkbox);
    labelEl.appendChild(textBox);
    policyCard.appendChild(labelEl);
  }
  container.appendChild(policyCard);

  // 3. 四维独立风险类别启停
  const catCard = doc.createElement('section');
  catCard.className = 'js-card';
  catCard.innerHTML = `
    <div class="js-section-title">独立风险识别类别开关</div>
    <div class="js-hint">四类风险评分严格独立计算（骚扰、岗位异常与站外沟通绝不直接叠加充当诈骗定性）。</div>
  `;

  (Object.keys(CATEGORY_LABELS) as RiskCategory[]).forEach((catKey) => {
    const row = doc.createElement('label');
    row.className = 'js-switch-row';

    const cb = doc.createElement('input');
    cb.type = 'checkbox';
    cb.checked = settings.categories[catKey];
    cb.setAttribute('data-testid', `category-${catKey}`);
    cb.addEventListener('change', () => {
      void store.updateFilterSettings({
        categories: {
          ...settings.categories,
          [catKey]: cb.checked
        }
      }).catch(uiError);
    });

    const span = doc.createElement('span');
    span.className = 'js-item-title';
    span.textContent = CATEGORY_LABELS[catKey];

    row.appendChild(cb);
    row.appendChild(span);
    catCard.appendChild(row);
  });
  container.appendChild(catCard);

  // 4. 当前拦截规则明细与单规则忽略/启用管理
  const rulesCard = doc.createElement('section');
  rulesCard.className = 'js-card';
  rulesCard.innerHTML = `
    <div class="js-section-title">当前拦截规则清单（共 ${rules.length} 条，已忽略 ${ignoredSet.size} 条）</div>
  `;

  const listEl = doc.createElement('div');
  listEl.className = 'js-rule-list';

  for (const rule of rules) {
    const isIgnored = ignoredSet.has(rule.id);
    const ruleRow = doc.createElement('div');
    ruleRow.className = `js-rule-item ${isIgnored ? 'ignored' : ''}`;
    ruleRow.setAttribute('data-rule-id', rule.id);

    const info = doc.createElement('div');
    info.innerHTML = `
      <div class="js-item-title">[${rule.category}] ${rule.name} ${isIgnored ? '（已忽略）' : ''}</div>
      <div class="js-hint">${rule.description}</div>
    `;

    const btn = doc.createElement('button');
    btn.type = 'button';
    btn.className = 'js-secondary-btn';
    btn.setAttribute('data-testid', `toggle-rule-${rule.id}`);
    btn.textContent = isIgnored ? '重新启用' : '忽略规则';
    btn.addEventListener('click', () => {
      const nextIgnored = isIgnored
        ? settings.ignoredRuleIds.filter((id) => id !== rule.id)
        : [...settings.ignoredRuleIds, rule.id];
      void store.updateFilterSettings({ ignoredRuleIds: nextIgnored }).catch(uiError);
    });

    ruleRow.appendChild(info);
    ruleRow.appendChild(btn);
    listEl.appendChild(ruleRow);
  }

  rulesCard.appendChild(listEl);
  container.appendChild(rulesCard);

  // 5. 版本与构建产物一致性核对卡片（严禁伪造不可用字段，缺失显示 unknown）
  const buildInfo = getBuildInfo();
  const versionCard = doc.createElement('section');
  versionCard.className = 'js-card';
  versionCard.setAttribute('data-testid', 'version-info-card');
  versionCard.innerHTML = `
    <div class="js-section-title">版本与构建核对信息</div>
    <div class="js-hint" style="line-height:1.7;font-family:ui-monospace,SFMono-Regular,Consolas,monospace;">
      <div data-testid="version-product">JobShield 版本：${escapeHtml(buildInfo.productVersion)}</div>
      <div data-testid="version-manifest">Manifest 版本：${escapeHtml(buildInfo.manifestVersion)}</div>
      <div data-testid="version-build-id">Build ID：${escapeHtml(buildInfo.gitCommit)}</div>
      <div data-testid="version-build-time">Build Time：${escapeHtml(buildInfo.buildTimestamp)}</div>
    </div>
  `;
  container.appendChild(versionCard);
}
