import {failed} from '../diagnostics';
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
import {
  createEmptyUserPreferences,
  sanitizeUserPreferences,
  serializePreferencesForCompare,
  type UserPreferencesInput
} from '../../features/discovery/preference-model';

export { createEmptyUserPreferences };

export interface StoreSchema {
  filterSettings: FilterSettings;
  hiddenRecords: HiddenRecord[];
  whitelist: WhitelistEntry[];
  userPreferences: UserPreferences;
  discoveryState: DiscoveryRuntimeState;
}

export type StoreKey = keyof StoreSchema;
export type StoreChangeListener = (changedKeys: StoreKey[]) => void;
export type StorageBackendMode = 'chrome_storage' | 'memory';

export interface StorageChangeItem {
  oldValue?: unknown;
  newValue?: unknown;
}

export type StorageAreaChangeHandler = (
  changes: Record<string, StorageChangeItem>,
  areaName: string
) => void;

/**
 * 抽象 Chrome Storage Area（默认对接 chrome.storage.local，测试也可注入故障/多实例共享适配器）
 */
export interface StorageAreaAdapter {
  get: (
    keys: string[] | string | Record<string, unknown> | null,
    callback?: (items: Record<string, unknown>) => void
  ) => Promise<Record<string, unknown>> | void;
  set: (
    items: Record<string, unknown>,
    callback?: () => void
  ) => Promise<void> | void;
}

export interface StorageEventsAdapter {
  addListener: (callback: StorageAreaChangeHandler) => void;
  removeListener?: (callback: StorageAreaChangeHandler) => void;
}

export interface LocalStoreOptions {
  initialOverrides?: Partial<Omit<StoreSchema, 'userPreferences'>> & {
    userPreferences?: UserPreferencesInput;
  };
  /** 显式指定后端模式；未指定时自动检测是否存在真实 chrome.storage.local */
  backend?: StorageBackendMode;
  storageArea?: StorageAreaAdapter;
  storageEvents?: StorageEventsAdapter;
}

export type StorageOperationType = 'hydrate' | 'persist' | 'verify';

export class StorageOperationError extends Error {
  public readonly operation: StorageOperationType;
  public readonly keys: StoreKey[];
  public readonly causeDetail?: unknown;

  constructor(
    operation: StorageOperationType,
    keys: StoreKey[],
    message: string,
    causeDetail?: unknown
  ) {
    super(message);
    this.name = 'StorageOperationError';
    this.operation = operation;
    this.keys = [...keys];
    this.causeDetail = causeDetail;
  }
}

const STORAGE_KEYS: StoreKey[] = [
  'filterSettings',
  'hiddenRecords',
  'whitelist',
  'userPreferences',
  'discoveryState'
];

function detectChromeStorageArea(): StorageAreaAdapter | null {
  try {
    if (
      typeof chrome !== 'undefined' &&
      Boolean(chrome.storage) &&
      Boolean(chrome.storage.local)
    ) {
      return chrome.storage.local as unknown as StorageAreaAdapter;
    }
  } catch (err) {
    failed('storage', 'init', err);
  }
  return null;
}

function detectChromeStorageEvents(): StorageEventsAdapter | null {
  try {
    if (typeof chrome !== 'undefined' && Boolean(chrome.storage?.onChanged)) {
      return chrome.storage.onChanged as unknown as StorageEventsAdapter;
    }
  } catch (err) {
    failed('storage', 'init', err);
  }
  return null;
}

function getChromeLastErrorMessage(): string | null {
  try {
    return typeof chrome === 'undefined' ? null : chrome.runtime?.lastError?.message ?? null;
  } catch (err) {
    failed('runtime','action',err);
    return err instanceof Error ? err.message : 'Runtime unavailable';
  }
}

function isPromiseLike<T>(val: unknown): val is Promise<T> {
  return Boolean(val) && typeof (val as Promise<T>).then === 'function';
}

/**
 * 优先采用 Manifest V3 Promise API 读取；若宿主或测试桩仅支持回调签名，则退回回调并严格检查 chrome.runtime.lastError
 */
async function readStorageArea(
  area: StorageAreaAdapter,
  keys: StoreKey[]
): Promise<Record<string, unknown>> {
  try {
    if (area.get.length >= 2) {
      return await new Promise<Record<string, unknown>>((resolve, reject) => {
        area.get(keys, (items) => {
          const lastErr = getChromeLastErrorMessage();
          if (lastErr) {
            reject(new Error(lastErr));
            return;
          }
          resolve(items ?? {});
        });
      });
    }

    let callbackResult: Record<string, unknown> | undefined;
    let callbackInvoked = false;
    const ret = area.get(keys);

    if (isPromiseLike<Record<string, unknown>>(ret)) {
      const items = await ret;
      const lastErr = getChromeLastErrorMessage();
      if (lastErr) {
        throw new Error(lastErr);
      }
      return items ?? {};
    }

    // 某些轻量同步/回调测试桩函数 length < 2（如 (...args) => {}），回退到回调调用
    return await new Promise<Record<string, unknown>>((resolve, reject) => {
      const maybePromise = area.get(keys, (items) => {
        callbackInvoked = true;
        callbackResult = items ?? {};
        const lastErr = getChromeLastErrorMessage();
        if (lastErr) {
          reject(new Error(lastErr));
          return;
        }
        resolve(callbackResult);
      });
      if (isPromiseLike<Record<string, unknown>>(maybePromise)) {
        maybePromise.then(
          (items) => {
            if (!callbackInvoked) resolve(items ?? {});
          },
          (err) => {
            if (!callbackInvoked) reject(err);
          }
        );
      }
    });
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new StorageOperationError(
      'hydrate',
      keys,
      `读取本地存储失败（${keys.join(', ')}）：${detail}`,
      err
    );
  }
}

/**
 * 优先采用 Manifest V3 Promise API 写入；若使用回调则严格检查 chrome.runtime.lastError
 */
async function writeStorageArea(
  area: StorageAreaAdapter,
  payload: Record<string, unknown>,
  keys: StoreKey[]
): Promise<void> {
  try {
    if (area.set.length >= 2) {
      await new Promise<void>((resolve, reject) => {
        area.set(payload, () => {
          const lastErr = getChromeLastErrorMessage();
          if (lastErr) {
            reject(new Error(lastErr));
            return;
          }
          resolve();
        });
      });
      return;
    }

    const ret = area.set(payload);
    if (isPromiseLike<void>(ret)) {
      await ret;
      const lastErr = getChromeLastErrorMessage();
      if (lastErr) {
        throw new Error(lastErr);
      }
      return;
    }

    // 兼容无返回值回调桩；若测试桩为同步单参数 set(p)（不触发回调），亦安全检测函数参数个数
    if (area.set.length === 1) {
      const lastErr = getChromeLastErrorMessage();
      if (lastErr) {
        throw new Error(lastErr);
      }
      return;
    }

    let callbackInvoked = false;
    await new Promise<void>((resolve, reject) => {
      const maybePromise = area.set(payload, () => {
        callbackInvoked = true;
        const lastErr = getChromeLastErrorMessage();
        if (lastErr) {
          reject(new Error(lastErr));
          return;
        }
        resolve();
      });
      if (isPromiseLike<void>(maybePromise)) {
        maybePromise.then(
          () => {
            if (!callbackInvoked) resolve();
          },
          (err) => {
            if (!callbackInvoked) reject(err);
          }
        );
      }
    });
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new StorageOperationError(
      'persist',
      keys,
      `保存本地配置失败（${keys.join(', ')}）：${detail}`,
      err
    );
  }
}

function isLegacyStoreOverrides(
  arg: LocalStoreOptions | Partial<StoreSchema> | undefined
): arg is Partial<StoreSchema> {
  if (!arg || typeof arg !== 'object') return false;
  return (
    'filterSettings' in arg ||
    'hiddenRecords' in arg ||
    'whitelist' in arg ||
    'userPreferences' in arg ||
    'discoveryState' in arg
  );
}

const VALID_SORT_MODES = new Set([
  'platform_default',
  'match_first',
  'salary_first',
  'quality_first',
  'low_risk_first'
]);

function sanitizeDiscoveryState(raw: unknown): DiscoveryRuntimeState {
  if (raw && typeof raw === 'object') {
    const mode = (raw as Partial<DiscoveryRuntimeState>).sortMode;
    if (typeof mode === 'string' && VALID_SORT_MODES.has(mode)) {
      return { sortMode: mode as DiscoveryRuntimeState['sortMode'] };
    }
  }
  return { sortMode: 'platform_default' };
}

/**
 * 统一本地状态仓库（JobShield 2.0 增强版）：
 * 1. 明确区分正式 Chrome 持久化环境 ('chrome_storage') 与测试内存环境 ('memory')
 * 2. 串行写入队列防止连续点击数据竞争，异步旧 hydrate 绝不覆盖已提交的新偏好
 * 3. 先持久化并回读校验一致后，才提交正式内存状态并通知订阅者
 * 4. 完整管理 subscribe 与 chrome.storage.onChanged 生命周期（支持 dispose 卸载）
 */
export class LocalStore {
  private memoryCache: StoreSchema;
  private readonly listeners = new Set<StoreChangeListener>();
  private readonly backendMode: StorageBackendMode;
  private readonly storageArea: StorageAreaAdapter | null;
  private readonly storageEvents: StorageEventsAdapter | null;
  private boundStorageChangeHandler: StorageAreaChangeHandler | null = null;

  /** 每个键的本地写入版本号，用于防止慢速 hydrate 旧读取覆盖期间发生的新写入 */
  private readonly keyWriteVersions: Record<StoreKey, number> = {
    filterSettings: 0,
    hiddenRecords: 0,
    whitelist: 0,
    userPreferences: 0,
    discoveryState: 0
  };

  /** 当前实例正在执行持久化+回读校验的本地写入计数，避免 onChanged 自回声在回读校验前提前污染内存态 */
  private readonly pendingLocalWrites: Record<StoreKey, number> = {
    filterSettings: 0,
    hiddenRecords: 0,
    whitelist: 0,
    userPreferences: 0,
    discoveryState: 0
  };

  /** 串行化写入链，杜绝连续点击保存产生并发竞态 */
  private writeQueue: Promise<void> = Promise.resolve();
  private hydrated = false;
  private disposed = false;

  constructor(optionsOrOverrides?: LocalStoreOptions | Partial<StoreSchema>) {
    const opts: LocalStoreOptions = isLegacyStoreOverrides(optionsOrOverrides)
      ? { initialOverrides: optionsOrOverrides }
      : (optionsOrOverrides ?? {});

    const detectedArea = opts.storageArea ?? detectChromeStorageArea();
    const detectedEvents = opts.storageEvents ?? detectChromeStorageEvents();

    if (opts.backend === 'memory') {
      this.backendMode = 'memory';
      this.storageArea = null;
      this.storageEvents = null;
    } else if (opts.backend === 'chrome_storage' || detectedArea !== null) {
      this.backendMode = detectedArea ? 'chrome_storage' : 'memory';
      this.storageArea = detectedArea;
      this.storageEvents = detectedEvents;
    } else {
      this.backendMode = 'memory';
      this.storageArea = null;
      this.storageEvents = null;
    }

    const init = opts.initialOverrides;
    this.memoryCache = {
      filterSettings: sanitizeFilterSettings(
        init?.filterSettings ?? createDefaultFilterSettings()
      ),
      hiddenRecords: Array.isArray(init?.hiddenRecords) ? [...init.hiddenRecords] : [],
      whitelist: Array.isArray(init?.whitelist) ? [...init.whitelist] : [],
      userPreferences: sanitizeUserPreferences(init?.userPreferences ?? null),
      discoveryState: sanitizeDiscoveryState(init?.discoveryState)
    };

    this.bindChromeStorageEvents();
  }

  public getBackendMode(): StorageBackendMode {
    return this.backendMode;
  }

  public isHydrated(): boolean {
    return this.hydrated;
  }

  /**
   * 从持久化存储恢复状态：
   * - 读取失败必须显式抛出 StorageOperationError，绝不静默伪装成空配置成功
   * - 若读取期间某个键已发生更新写入，保留最新写入值，绝不用旧快照覆盖新偏好
   */
  public async hydrate(): Promise<StoreSchema> {
    if (this.backendMode === 'chrome_storage' && this.storageArea) {
      const versionBeforeRead = { ...this.keyWriteVersions };
      const raw = await readStorageArea(this.storageArea, STORAGE_KEYS);
      if (this.disposed) return this.getSnapshot();
      this.applyHydratedData(raw, versionBeforeRead);
    }
    this.hydrated = true;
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
        employmentTypes: [...this.memoryCache.userPreferences.employmentTypes],
        workArrangements: [...this.memoryCache.userPreferences.workArrangements],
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
    return this.enqueueWrite(async () => {
      const next = sanitizeFilterSettings({
        ...this.memoryCache.filterSettings,
        ...patch,
        categories: {
          ...this.memoryCache.filterSettings.categories,
          ...(patch.categories ?? {})
        }
      });
      this.keyWriteVersions.filterSettings++;
      this.pendingLocalWrites.filterSettings++;
      try {
        await this.persistToBackend({ filterSettings: next }, ['filterSettings']);
        if(this.disposed)throw new Error('Store disposed');
        this.memoryCache.filterSettings = next;
      } finally {
        this.pendingLocalWrites.filterSettings--;
      }
      this.notify(['filterSettings']);
      return sanitizeFilterSettings(next);
    });
  }

  public getHiddenRecords(): HiddenRecord[] {
    return [...this.memoryCache.hiddenRecords];
  }

  public async setHiddenRecords(records: HiddenRecord[]): Promise<void> {
    return this.enqueueWrite(async () => {
      const next = [...records];
      this.keyWriteVersions.hiddenRecords++;
      this.pendingLocalWrites.hiddenRecords++;
      try {
        await this.persistToBackend({ hiddenRecords: next }, ['hiddenRecords']);
        if(this.disposed)throw new Error('Store disposed');
        this.memoryCache.hiddenRecords = next;
      } finally {
        this.pendingLocalWrites.hiddenRecords--;
      }
      this.notify(['hiddenRecords']);
    });
  }

  public getWhitelist(): WhitelistEntry[] {
    return [...this.memoryCache.whitelist];
  }

  public async setWhitelist(entries: WhitelistEntry[]): Promise<void> {
    return this.enqueueWrite(async () => {
      const next = [...entries];
      this.keyWriteVersions.whitelist++;
      this.pendingLocalWrites.whitelist++;
      try {
        await this.persistToBackend({ whitelist: next }, ['whitelist']);
        if(this.disposed)throw new Error('Store disposed');
        this.memoryCache.whitelist = next;
      } finally {
        this.pendingLocalWrites.whitelist--;
      }
      this.notify(['whitelist']);
    });
  }

  public getUserPreferences(): UserPreferences {
    return this.getSnapshot().userPreferences;
  }

  /**
   * 更新用户求职偏好（带串行队列、持久化结果校验、保存后回读确认）：
   * - 仅当存储写入与回读比对全部成功后，才提交正式内存状态并广播通知
   */
  public async updateUserPreferences(
    patch: UserPreferencesInput
  ): Promise<UserPreferences> {
    return this.enqueueWrite(async () => {
      const current = this.memoryCache.userPreferences;
      const mergedInput: UserPreferencesInput = {
        ...current,
        ...patch,
        weights: {
          ...current.weights,
          ...(patch.weights ?? {})
        }
      };

      // 若调用方传入 legacy workTypes 而未传新字段，允许按 legacy workTypes 覆盖迁移
      if (
        Array.isArray(patch.workTypes) &&
        patch.employmentTypes === undefined &&
        patch.workArrangements === undefined
      ) {
        delete mergedInput.employmentTypes;
        delete mergedInput.workArrangements;
      }

      const next = sanitizeUserPreferences(mergedInput);
      this.keyWriteVersions.userPreferences++;
      this.pendingLocalWrites.userPreferences++;
      try {
        const verified = await this.persistAndVerifyUserPreferences(next);
        if(this.disposed)throw new Error('Store disposed');
        this.memoryCache.userPreferences = verified;
      } finally {
        this.pendingLocalWrites.userPreferences--;
      }
      this.notify(['userPreferences']);
      return this.getUserPreferences();
    });
  }

  public getDiscoveryState(): DiscoveryRuntimeState {
    return { ...this.memoryCache.discoveryState };
  }

  public async updateDiscoveryState(
    patch: Partial<DiscoveryRuntimeState>
  ): Promise<DiscoveryRuntimeState> {
    return this.enqueueWrite(async () => {
      const next = sanitizeDiscoveryState({
        ...this.memoryCache.discoveryState,
        ...patch
      });
      this.keyWriteVersions.discoveryState++;
      this.pendingLocalWrites.discoveryState++;
      try {
        await this.persistToBackend({ discoveryState: next }, ['discoveryState']);
        if(this.disposed)throw new Error('Store disposed');
        this.memoryCache.discoveryState = next;
      } finally {
        this.pendingLocalWrites.discoveryState--;
      }
      this.notify(['discoveryState']);
      return { ...next };
    });
  }

  public subscribe(listener: StoreChangeListener): () => void {
    if (this.disposed) {
      return () => {};
    }
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public getSubscriberCount(): number {
    return this.listeners.size;
  }

  /**
   * 销毁当前 Store 实例，彻底移除所有内存订阅者与 chrome.storage.onChanged 监听器
   */
  public dispose(): void {
    this.disposed = true;
    this.listeners.clear();
    try {
      if(this.boundStorageChangeHandler)this.storageEvents?.removeListener?.(this.boundStorageChangeHandler);
    } catch(err){failed('storage','dispose',err)}
    this.boundStorageChangeHandler = null;
  }

  private enqueueWrite<T>(task: () => Promise<T>): Promise<T> {
    const resultPromise = this.writeQueue.then(()=>{
      if(this.disposed)throw new Error('Store disposed');
      return task();
    });
    // 保持队列链在单次写入报错后仍可继续处理后续请求，同时把错误原样抛给当前调用者
    this.writeQueue = resultPromise.then(
      () => undefined,
      err => failed('storage','write',err)
    );
    return resultPromise;
  }

  private async persistToBackend(
    payload: Partial<StoreSchema>,
    keys: StoreKey[]
  ): Promise<void> {
    if (this.backendMode === 'chrome_storage' && this.storageArea) {
      await writeStorageArea(this.storageArea, payload as Record<string, unknown>, keys);
    }
  }

  private async persistAndVerifyUserPreferences(
    expected: UserPreferences
  ): Promise<UserPreferences> {
    if (this.backendMode !== 'chrome_storage' || !this.storageArea) {
      return expected;
    }

    await writeStorageArea(
      this.storageArea,
      { userPreferences: expected },
      ['userPreferences']
    );

    if(this.disposed)throw new Error('Store disposed');
    // 保存后重新读取，确认落盘数据与刚刚提交的偏好完全一致
    let readBackRaw: Record<string, unknown>;
    try {
      readBackRaw = await readStorageArea(this.storageArea, ['userPreferences']);
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      throw new StorageOperationError(
        'verify',
        ['userPreferences'],
        `偏好保存后回读验证失败：${detail}`,
        err
      );
    }

    if (!readBackRaw || readBackRaw.userPreferences === undefined) {
      throw new StorageOperationError(
        'verify',
        ['userPreferences'],
        '偏好保存后回读验证失败：存储中未读取到已写入的 userPreferences'
      );
    }

    const verified = sanitizeUserPreferences(
      readBackRaw.userPreferences as UserPreferencesInput
    );

    if (
      serializePreferencesForCompare(verified) !==
      serializePreferencesForCompare(expected)
    ) {
      throw new StorageOperationError(
        'verify',
        ['userPreferences'],
        '偏好保存后回读验证失败：读取到的偏好数据与提交内容不一致'
      );
    }

    return verified;
  }

  private notify(changedKeys: StoreKey[]): void {
    if (this.disposed || changedKeys.length === 0) return;
    for (const listener of Array.from(this.listeners)) {
      listener(changedKeys);
    }
  }

  private applyHydratedData(
    raw: Record<string, unknown>,
    expectedVersions?: Record<StoreKey, number>
  ): StoreKey[] {
    const appliedKeys: StoreKey[] = [];
    const canApply = (key: StoreKey): boolean =>
      !expectedVersions || this.keyWriteVersions[key] === expectedVersions[key];

    if (canApply('filterSettings') && raw.filterSettings && typeof raw.filterSettings === 'object') {
      const next = sanitizeFilterSettings(raw.filterSettings as Partial<FilterSettings>);
      if (JSON.stringify(next) !== JSON.stringify(this.memoryCache.filterSettings)) {
        this.memoryCache.filterSettings = next;
        appliedKeys.push('filterSettings');
      }
    }

    if (canApply('hiddenRecords') && Array.isArray(raw.hiddenRecords)) {
      const next = raw.hiddenRecords as HiddenRecord[];
      if (JSON.stringify(next) !== JSON.stringify(this.memoryCache.hiddenRecords)) {
        this.memoryCache.hiddenRecords = [...next];
        appliedKeys.push('hiddenRecords');
      }
    }

    if (canApply('whitelist') && Array.isArray(raw.whitelist)) {
      const next = raw.whitelist as WhitelistEntry[];
      if (JSON.stringify(next) !== JSON.stringify(this.memoryCache.whitelist)) {
        this.memoryCache.whitelist = [...next];
        appliedKeys.push('whitelist');
      }
    }

    if (
      canApply('userPreferences') &&
      raw.userPreferences &&
      typeof raw.userPreferences === 'object'
    ) {
      const next = sanitizeUserPreferences(raw.userPreferences as UserPreferencesInput);
      if (
        serializePreferencesForCompare(next) !==
        serializePreferencesForCompare(this.memoryCache.userPreferences)
      ) {
        this.memoryCache.userPreferences = next;
        appliedKeys.push('userPreferences');
      }
    }

    if (canApply('discoveryState') && raw.discoveryState && typeof raw.discoveryState === 'object') {
      const next = sanitizeDiscoveryState(raw.discoveryState);
      if (next.sortMode !== this.memoryCache.discoveryState.sortMode) {
        this.memoryCache.discoveryState = next;
        appliedKeys.push('discoveryState');
      }
    }

    return appliedKeys;
  }

  private bindChromeStorageEvents(): void {
    if (this.boundStorageChangeHandler || !this.storageEvents) return;

    this.boundStorageChangeHandler = (changes, areaName) => {
      if (this.disposed || areaName !== 'local') return;
      const rawPatch: Record<string, unknown> = {};
      let hasCandidate = false;

      for (const key of STORAGE_KEYS) {
        if (key in changes && this.pendingLocalWrites[key] === 0) {
          rawPatch[key] = changes[key].newValue;
          hasCandidate = true;
        }
      }

      if (!hasCandidate) return;
      // 仅当外部变更与当前内存态确实不同（如跨 Popup/Content Script 实例同步）才更新并广播，避免自身写入二次重入广播
      const actuallyChanged = this.applyHydratedData(rawPatch);
      if (actuallyChanged.length > 0) {
        for (const k of actuallyChanged) {
          this.keyWriteVersions[k]++;
        }
        this.notify(actuallyChanged);
      }
    };

    try {
      this.storageEvents.addListener(this.boundStorageChangeHandler);
    } catch (err) {
      this.boundStorageChangeHandler = null;
      failed('storage', 'init', err);
    }
  }
}
