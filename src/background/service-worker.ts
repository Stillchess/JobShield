import type { HiddenRecord } from '../types/state';
import { createDefaultFilterSettings } from '../features/filtering/filter-settings';
import { createEmptyUserPreferences } from '../core/storage/local-store';

function updateActionBadge(records: HiddenRecord[] | undefined, enabled: boolean): void {
  if (typeof chrome === 'undefined' || !chrome.action) return;

  if (!enabled) {
    void chrome.action.setBadgeText({ text: 'OFF' });
    void chrome.action.setBadgeBackgroundColor({ color: '#64748b' });
    return;
  }

  const activeCount = Array.isArray(records)
    ? records.filter((r) => !r.manuallyRestored && !r.whitelisted).length
    : 0;

  void chrome.action.setBadgeText({ text: activeCount > 0 ? String(activeCount) : '' });
  void chrome.action.setBadgeBackgroundColor({ color: '#dc2626' });
}

if (typeof chrome !== 'undefined' && chrome.runtime?.onInstalled) {
  chrome.runtime.onInstalled.addListener(() => {
    chrome.storage.local.get(
      ['filterSettings', 'hiddenRecords', 'whitelist', 'userPreferences', 'discoveryState'],
      (existing) => {
        const initPatch: Record<string, unknown> = {};
        if (!existing.filterSettings) {
          initPatch.filterSettings = createDefaultFilterSettings();
        }
        if (!Array.isArray(existing.hiddenRecords)) {
          initPatch.hiddenRecords = [];
        }
        if (!Array.isArray(existing.whitelist)) {
          initPatch.whitelist = [];
        }
        if (!existing.userPreferences) {
          initPatch.userPreferences = createEmptyUserPreferences();
        }
        if (!existing.discoveryState) {
          initPatch.discoveryState = { sortMode: 'platform_default' };
        }

        if (Object.keys(initPatch).length > 0) {
          chrome.storage.local.set(initPatch);
        }

        const settings = (existing.filterSettings ?? initPatch.filterSettings) as { enabled: boolean };
        const records = (existing.hiddenRecords ?? []) as HiddenRecord[];
        updateActionBadge(records, settings?.enabled ?? true);
      }
    );
  });

  chrome.storage.onChanged.addListener((_changes, areaName) => {
    if (areaName !== 'local') return;
    chrome.storage.local.get(['filterSettings', 'hiddenRecords'], (data) => {
      const enabled = (data.filterSettings as { enabled?: boolean } | undefined)?.enabled ?? true;
      const records = (data.hiddenRecords as HiddenRecord[] | undefined) ?? [];
      updateActionBadge(records, enabled);
    });
  });
}
