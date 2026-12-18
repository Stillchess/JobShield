export const PANEL_SHARED_CSS = `
* {
  box-sizing: border-box;
}

.js-panel-shell {
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
  font-size: 12.5px;
  line-height: 1.5;
  color: #1e293b;
  background: #f8fafc;
  width: 100%;
  min-width: 300px;
  max-width: 720px;
  margin: 0 auto;
  padding: 10px 12px;
}

.js-panel-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 10px;
  padding-bottom: 8px;
  border-bottom: 1px solid #e2e8f0;
}

.js-brand {
  font-size: 16px;
  font-weight: 700;
  color: #0f172a;
}

.js-brand-sub {
  font-size: 11px;
  color: #64748b;
}

.js-tabs {
  display: flex;
  gap: 6px;
  margin-bottom: 12px;
  background: #e2e8f0;
  padding: 4px;
  border-radius: 8px;
}

.js-tab-btn {
  flex: 1;
  appearance: none;
  border: none;
  background: transparent;
  color: #475569;
  font-weight: 600;
  font-size: 12px;
  padding: 7px 10px;
  border-radius: 6px;
  cursor: pointer;
}

.js-tab-btn.active {
  background: #ffffff;
  color: #0f172a;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);
}

.js-card {
  background: #ffffff;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  padding: 12px;
  margin-bottom: 10px;
}

.js-section-title {
  font-weight: 700;
  font-size: 13px;
  color: #0f172a;
  margin-bottom: 4px;
  display: flex;
  align-items: center;
  gap: 6px;
}

.js-item-title {
  font-weight: 600;
  font-size: 12.5px;
  color: #1e293b;
}

.js-hint {
  font-size: 11.5px;
  color: #64748b;
}

.js-row-between {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
}

.js-inline-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
}

.js-status-dot {
  width: 9px;
  height: 9px;
  border-radius: 50%;
  display: inline-block;
}

.js-status-dot.active {
  background: #16a34a;
}

.js-status-dot.paused {
  background: #94a3b8;
}

.js-primary-btn {
  appearance: none;
  border: 1px solid #0284c7;
  background: #0284c7;
  color: #ffffff;
  font-weight: 600;
  font-size: 12px;
  padding: 5px 10px;
  border-radius: 6px;
  cursor: pointer;
  white-space: nowrap;
  flex-shrink: 0;
}

.js-primary-btn.danger-outline {
  background: #ffffff;
  color: #dc2626;
  border-color: #fca5a5;
}

.js-secondary-btn {
  appearance: none;
  border: 1px solid #cbd5e1;
  background: #ffffff;
  color: #334155;
  font-size: 12px;
  padding: 5px 9px;
  border-radius: 6px;
  cursor: pointer;
  white-space: nowrap;
  flex-shrink: 0;
}

.js-primary-btn:disabled,
.js-secondary-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.js-switch-row {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 7px 0;
  border-top: 1px solid #f1f5f9;
  cursor: pointer;
}

.js-rule-list,
.js-record-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 8px;
}

.js-rule-item,
.js-record-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px;
  border: 1px solid #f1f5f9;
  border-radius: 6px;
  background: #f8fafc;
}

.js-rule-item.ignored {
  opacity: 0.62;
}

.js-record-body {
  flex: 1;
}

.js-safety-banner {
  background: #fffbeb;
  border: 1px solid #fde68a;
  color: #92400e;
  border-radius: 6px;
  padding: 7px 10px;
  font-size: 11.5px;
  margin-top: 4px;
}

.js-empty {
  padding: 14px;
  text-align: center;
  color: #64748b;
  font-size: 12px;
  background: #f8fafc;
  border-radius: 6px;
}

.js-form-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  margin-top: 8px;
}

.js-field {
  display: flex;
  flex-direction: column;
  gap: 3px;
  font-size: 11.5px;
  color: #334155;
}

.js-field input,
.js-field select {
  padding: 5px 7px;
  border: 1px solid #cbd5e1;
  border-radius: 5px;
  font-size: 12px;
}

.js-worktype-row {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  align-items: center;
  margin-top: 8px;
}

.js-inline-check {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 12px;
}

.js-discovery-card {
  border: 1px solid #e2e8f0;
  border-radius: 7px;
  padding: 9px 10px;
  background: #ffffff;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.js-salary-tag {
  color: #0284c7;
  font-weight: 700;
  margin-left: 6px;
}

.js-score-trio {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin: 3px 0;
}

.js-badge {
  font-size: 11px;
  font-weight: 600;
  padding: 2px 8px;
  border-radius: 999px;
}

.js-badge.match {
  background: #dcfce7;
  color: #166534;
}

.js-badge.quality {
  background: #dbeafe;
  color: #1e40af;
}

.js-badge.safe {
  background: #f1f5f9;
  color: #475569;
}

.js-badge.risk {
  background: #fee2e2;
  color: #991b1b;
}

.js-risk-alert {
  color: #b45309;
  background: #fffbeb;
  border-radius: 4px;
  padding: 4px 7px;
  font-size: 11.5px;
}
`;
