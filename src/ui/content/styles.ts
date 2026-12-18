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

.js-discovery-bar {
  background: #f0fdf4;
  border: 1px solid #bbf7d0;
  border-radius: 7px;
  padding: 7px 10px;
  margin: 6px 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.js-discovery-bar.has-risk {
  background: #fff7ed;
  border-color: #fed7aa;
}

.js-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
}

.js-pill {
  padding: 2px 7px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 600;
}

.js-pill-match {
  background: #dcfce7;
  color: #166534;
}

.js-pill-quality {
  background: #dbeafe;
  color: #1e40af;
}

.js-pill-risk-safe {
  background: #f1f5f9;
  color: #475569;
}

.js-pill-risk-alert {
  background: #fee2e2;
  color: #991b1b;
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
