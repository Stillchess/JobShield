import type {
  DiscoveryRuntimeState,
  FilterSettings,
  HiddenRecord,
  WhitelistEntry
} from '../../types/state';
import type { UserPreferences } from '../../types/discovery';
import {
  createDefaultFilterSettings,
  sanitizeFilterSettings
} from '../../features/filtering/filter-settings';

export interface StoreSchema {
  filterSettings: FilterSettings;
  hiddenRecords: HiddenRecord[];
  whitelist: WhitelistEntry[];
  userPreferences: UserPreferences;
  discoveryState: DiscoveryRuntimeState;
}

export type StoreChangeListener = (changedKeys: Array<keyof StoreSchema>) => void;

const STORAGE_KEYS: Array<keyof StoreSchema> = [
  'filterSettings',
  'hiddenRecords',
  'whitelist',
  'userPreferences',
  'discoveryState'
];

export function createEmptyUserPreferences(): UserPreferences {
  // 严格遵循规范：用户没有填写某项偏好时保持空/null，绝不擅自假设用户期望薪资或城市
  return {
    expectedSalaryMin: null,
    expectedSalaryMax: null,
    expectedCities: [],
    targetRoles: [],
    workTypes: [],
    experienceRequirement: null,
    excludedIndustries: [],
    focusKeywords: [],
    excludedKeywords: [],
    weights: {
      salary: 1.0,
      location: 1.0,
      roleTitle: 1.2,
      skills: 1.0,
      experience: 0.9,
      workType: 0.8,
      completeness: 0.7,
      keywords: 1.1
    }
  };
}

function hasChromeStorageLocal(): boolean {
  return (
    typeof chrome !== 'undefined' &&
    Boolean(chrome.storage) &&
    Boolean(chrome.storage.local)
  );
}

/**
 * 统一本地状态仓库：所有配置、隐藏记录、白名单与岗位偏好仅保存在本地，修改后即时广播生效
 */
export class LocalStore {
  private memoryCache: StoreSchema;
  private readonly listeners = new Set<StoreChangeListener>();
  private chromeListenerBound = false;

  constructor(initialOverrides?: Partial<StoreSchema>) {
    this.memoryCache = {
      filterSettings: sanitizeFilterSettings(initialOverrides?.filterSettings ?? createDefaultFilterSettings()),
      hiddenRecords: initialOverrides?.hiddenRecords ? [...initialOverrides.hiddenRecords] : [],
      whitelist: initialOverrides?.whitelist ? [...initialOverrides.whitelist] : [],
      userPreferences: initialOverrides?.userPreferences ?? createEmptyUserPreferences(),
      discoveryState: initialOverrides?.discoveryState ?? { sortMode: 'platform_default' }
    };
    this.bindChromeStorageEvents();
  }

  public async hydrate(): Promise<StoreSchema> {
    if (hasChromeStorageLocal()) {
      const raw = await new Promise<Record<string, unknown>>((resolve) => {
        chrome.storage.local.get(STORAGE_KEYS, (items) => resolve(items ?? {}));
      });
      this.applyHydratedData(raw);
    }
    return this.getSnapshot();
  }

  public getSnapshot(): StoreSchema {
    return {
      filterSettings: sanitizeFilterSettings(this.memoryCache.filterSettings),
      hiddenRecords: [...this.memoryCache.hiddenRecords],
      whitelist: [...this.memoryCache.whitelist],
      userPreferences: {
        ...this.memoryCache.userPreferences,
        expectedCities: [...this.memoryCache.userPreferences.expectedCities],
        targetRoles: [...this.memoryCache.userPreferences.targetRoles],
        workTypes: [...this.memoryCache.userPreferences.workTypes],
        excludedIndustries: [...this.memoryCache.userPreferences.excludedIndustries],
        focusKeywords: [...this.memoryCache.userPreferences.focusKeywords],
        excludedKeywords: [...this.memoryCache.userPreferences.excludedKeywords],
        weights: { ...this.memoryCache.userPreferences.weights }
      },
      discoveryState: { ...this.memoryCache.discoveryState }
    };
  }

  public getFilterSettings(): FilterSettings {
    return sanitizeFilterSettings(this.memoryCache.filterSettings);
  }

  public async updateFilterSettings(patch: Partial<FilterSettings>): Promise<FilterSettings> {
    const next = sanitizeFilterSettings({
      ...this.memoryCache.filterSettings,
      ...patch,
      categories: {
        ...this.memoryCache.filterSettings.categories,
        ...(patch.categories ?? {})
      }
    });
    this.memoryCache.filterSettings = next;
    await this.persistKeys({ filterSettings: next }, ['filterSettings']);
    return next;
  }

  public getHiddenRecords(): HiddenRecord[] {
    return [...this.memoryCache.hiddenRecords];
  }

  public async setHiddenRecords(records: HiddenRecord[]): Promise<void> {
    this.memoryCache.hiddenRecords = [...records];
    await this.persistKeys({ hiddenRecords: this.memoryCache.hiddenRecords }, ['hiddenRecords']);
  }

  public getWhitelist(): WhitelistEntry[] {
    return [...this.memoryCache.whitelist];
  }

  public async setWhitelist(entries: WhitelistEntry[]): Promise<void> {
    this.memoryCache.whitelist = [...entries];
    await this.persistKeys({ whitelist: this.memoryCache.whitelist }, ['whitelist']);
  }

  public getUserPreferences(): UserPreferences {
    return this.getSnapshot().userPreferences;
  }

  public async updateUserPreferences(patch: Partial<UserPreferences>): Promise<UserPreferences> {
    const current = this.memoryCache.userPreferences;
    const next: UserPreferences = {
      ...current,
      ...patch,
      weights: {
        ...current.weights,
        ...(patch.weights ?? {})
      }
    };
    this.memoryCache.userPreferences = next;
    await this.persistKeys({ userPreferences: next }, ['userPreferences']);
    return this.getUserPreferences();
  }

  public getDiscoveryState(): DiscoveryRuntimeState {
    return { ...this.memoryCache.discoveryState };
  }

  public async updateDiscoveryState(patch: Partial<DiscoveryRuntimeState>): Promise<DiscoveryRuntimeState> {
    const next: DiscoveryRuntimeState = {
      ...this.memoryCache.discoveryState,
      ...patch
    };
    this.memoryCache.discoveryState = next;
    await this.persistKeys({ discoveryState: next }, ['discoveryState']);
    return next;
  }

  public subscribe(listener: StoreChangeListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private async persistKeys(
    payload: Partial<StoreSchema>,
    changedKeys: Array<keyof StoreSchema>
  ): Promise<void> {
    if (hasChromeStorageLocal()) {
      await new Promise<void>((resolve) => {
        chrome.storage.local.set(payload, () => resolve());
      });
    }
    this.notify(changedKeys);
  }

  private notify(changedKeys: Array<keyof StoreSchema>): void {
    for (const listener of this.listeners) {
      listener(changedKeys);
    }
  }

  private applyHydratedData(raw: Record<string, unknown>): void {
    if (raw.filterSettings && typeof raw.filterSettings === 'object') {
      this.memoryCache.filterSettings = sanitizeFilterSettings(raw.filterSettings as Partial<FilterSettings>);
    }
    if (Array.isArray(raw.hiddenRecords)) {
      this.memoryCache.hiddenRecords = raw.hiddenRecords as HiddenRecord[];
    }
    if (Array.isArray(raw.whitelist)) {
      this.memoryCache.whitelist = raw.whitelist as WhitelistEntry[];
    }
    if (raw.userPreferences && typeof raw.userPreferences === 'object') {
      this.memoryCache.userPreferences = {
        ...createEmptyUserPreferences(),
        ...(raw.userPreferences as Partial<UserPreferences>)
      };
    }
    if (raw.discoveryState && typeof raw.discoveryState === 'object') {
      this.memoryCache.discoveryState = raw.discoveryState as DiscoveryRuntimeState;
    }
  }

  private bindChromeStorageEvents(): void {
    if (this.chromeListenerBound) return;
    if (typeof chrome !== 'undefined' && chrome.storage?.onChanged) {
      this.chromeListenerBound = true;
      chrome.storage.onChanged.addListener((changes, areaName) => {
        if (areaName !== 'local') return;
        const updatedKeys: Array<keyof StoreSchema> = [];
        const rawPatch: Record<string, unknown> = {};

        for (const key of STORAGE_KEYS) {
          if (key in changes) {
            rawPatch[key] = changes[key].newValue;
            updatedKeys.push(key);
          }
        }

        if (updatedKeys.length > 0) {
          this.applyHydratedData(rawPatch);
          this.notify(updatedKeys);
        }
      });
    }
  }
}
