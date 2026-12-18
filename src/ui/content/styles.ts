export const PAGE_STYLE_ID = 'jobshield-global-styles';

/**
 * 注入宿主页面的无损可恢复样式：
 * 绝不删除平台原始 DOM 节点；隐藏/折叠态仅通过属性选择器隐藏非插件子元素，恢复时移除属性即 100% 还原
 */
export const HOST_PAGE_CSS = `
[data-jobshield-visual="blocked"] > *:not([data-jobshield-host="true"]) {
  display: none !important;
}

[data-jobshield-visual="collapsed"]:not([data-jobshield-expanded="true"]) > *:not([data-jobshield-host="true"]) {
  display: none !important;
}

[data-jobshield-visual="blocked"],
[data-jobshield-visual="collapsed"] {
  position: relative;
  min-height: 44px;
  list-style: none;
}

[data-jobshield-host="true"] {
  display: block !important;
  width: 100%;
  box-sizing: border-box;
}

[data-jobshield-discovery-host="true"] {
  display: block !important;
  width: 100%;
  box-sizing: border-box;
}

[data-jobshield-highlight="high-match"]:not([data-jobshield-visual="blocked"]):not([data-jobshield-visual="collapsed"]) {
  box-shadow: inset 3px 0 0 #10b981 !important;
  border-radius: 8px;
}

[data-jobshield-active-target="true"]:not([data-jobshield-visual="blocked"]) {
  outline: 2px solid #0284c7 !important;
  outline-offset: 2px !important;
  border-radius: 8px;
  transition: outline-color 0.2s ease;
}

.jobshield-flex-sortable-list {
  display: flex !important;
  flex-direction: column !important;
}
`;

export const SHADOW_WIDGET_CSS = `
:host {
  all: initial;
  display: block;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
  font-size: 12px;
  line-height: 1.5;
  color: #1f2937;
}

.js-banner {
  border-radius: 8px;
  padding: 10px 12px;
  margin: 6px 0;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  box-sizing: border-box;
}

.js-banner-blocked {
  background: #fef2f2;
  border: 1px solid #fecaca;
  color: #991b1b;
}

.js-banner-collapsed {
  background: #fffbeb;
  border: 1px solid #fde68a;
  color: #92400e;
}

.js-banner-warn {
  background: #f8fafc;
  border: 1px solid #cbd5e1;
  border-left: 3px solid #f59e0b;
  color: #334155;
  padding: 6px 10px;
}

.js-main {
  display: flex;
  flex-direction: column;
  gap: 3px;
  flex: 1 1 240px;
}

.js-title-row {
  display: flex;
  align-items: center;
  gap: 6px;
  font-weight: 600;
}

.js-tag {
  display: inline-block;
  padding: 1px 6px;
  border-radius: 4px;
  font-size: 11px;
  font-weight: 600;
}

.js-tag-block {
  background: #dc2626;
  color: #ffffff;
}

.js-tag-collapse {
  background: #d97706;
  color: #ffffff;
}

.js-tag-warn {
  background: #f59e0b;
  color: #ffffff;
}

.js-reason {
  font-size: 12px;
  opacity: 0.92;
}

.js-scores {
  font-size: 11px;
  opacity: 0.8;
}

.js-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

button.js-btn {
  appearance: none;
  border: 1px solid rgba(0, 0, 0, 0.16);
  background: #ffffff;
  color: #1f2937;
  border-radius: 5px;
  padding: 4px 8px;
  font-size: 11px;
  cursor: pointer;
  transition: background 0.15s ease;
}

button.js-btn:hover {
  background: #f3f4f6;
}

/* JobShield 2.0 轻量化单行岗位发现芯片条与按需展开详情 */
.js-discovery-wrap {
  margin: 4px 0 2px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.js-discovery-strip {
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 22px;
  padding: 2px 6px;
  border-radius: 6px;
  background: rgba(248, 250, 252, 0.9);
  border: 1px solid #e2e8f0;
}

.js-discovery-strip.is-high-match {
  background: #f0fdf4;
  border-color: #bbf7d0;
}

.js-discovery-strip.has-risk {
  background: #fff7ed;
  border-color: #fed7aa;
}

.js-pill {
  padding: 1px 7px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 600;
  white-space: nowrap;
  flex-shrink: 0;
}

.js-pill-match-high {
  background: #dcfce7;
  color: #166534;
}

.js-pill-match-mid {
  background: #e0f2fe;
  color: #075985;
}

.js-pill-match-low {
  background: #f1f5f9;
  color: #64748b;
}

.js-pill-quality {
  background: #eff6ff;
  color: #1d4ed8;
}

.js-pill-risk-safe {
  background: #f1f5f9;
  color: #475569;
}

.js-pill-risk-alert {
  background: #fee2e2;
  color: #991b1b;
}

.js-inline-reason {
  flex: 1 1 auto;
  min-width: 0;
  font-size: 11px;
  color: #475569;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

button.js-detail-toggle {
  appearance: none;
  border: none;
  background: transparent;
  color: #0284c7;
  font-size: 11px;
  font-weight: 600;
  padding: 1px 4px;
  cursor: pointer;
  white-space: nowrap;
  flex-shrink: 0;
}

button.js-detail-toggle:hover {
  text-decoration: underline;
}

.js-discovery-detail {
  background: #ffffff;
  border: 1px solid #e2e8f0;
  border-radius: 6px;
  padding: 7px 9px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.js-discovery-detail[hidden] {
  display: none !important;
}

.js-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
}

.js-meta-line {
  font-size: 11px;
  color: #374151;
}
`;

export function ensurePageStylesInjected(doc: Document = document): void {
  if (doc.getElementById(PAGE_STYLE_ID)) return;
  const styleEl = doc.createElement('style');
  styleEl.id = PAGE_STYLE_ID;
  styleEl.textContent = HOST_PAGE_CSS;
  (doc.head ?? doc.documentElement).appendChild(styleEl);
}
