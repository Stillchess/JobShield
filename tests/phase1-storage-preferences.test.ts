import { beforeEach, describe, expect, it } from 'vitest';
import { JobShieldRuntime } from '../src/content/index';
import {
  LocalStore,
  StorageOperationError,
  type StorageAreaAdapter,
  type StorageAreaChangeHandler,
  type StorageEventsAdapter
} from '../src/core/storage/local-store';
import { DEFAULT_DIMENSION_WEIGHTS } from '../src/features/discovery/preference-model';
import { HideController } from '../src/features/filtering/hide-controller';
import { RestoreController } from '../src/features/filtering/restore-controller';
import { WhitelistManager } from '../src/features/filtering/whitelist';
import { mountControlPanel } from '../src/ui/panel/panel-app';
import { renderJobDiscoveryTab } from '../src/ui/panel/tab-job-discovery';

/**
 * 模拟真实的 Manifest V3 Promise Storage + onChanged 广播总线（支持注入写入失败、读取失败、回读篡改与延迟）
 */
function createMockChromeStorageBus(initialData: Record<string, unknown> = {}) {
  const disk: Record<string, unknown> = structuredClone(initialData);
  const listeners = new Set<StorageAreaChangeHandler>();

  let failNextGet: string | null = null;
  let failNextSet: string | null = null;
  let corruptReadBackOnce = false;
  let getDelayMs = 0;
  let setDelayMs = 0;

  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  const storageArea: StorageAreaAdapter = {
    async get(keys) {
      if (getDelayMs > 0) await sleep(getDelayMs);
      if (failNextGet) {
        const msg = failNextGet;
        failNextGet = null;
        throw new Error(msg);
      }
      if (Array.isArray(keys)) {
        const out: Record<string, unknown> = {};
        for (const k of keys) {
          if (k in disk) out[k] = structuredClone(disk[k]);
        }
        if (corruptReadBackOnce && 'userPreferences' in out) {
          corruptReadBackOnce = false;
          (out.userPreferences as { expectedCities: string[] }).expectedCities = ['被篡改的不一致城市'];
        }
        return out;
      }
      return structuredClone(disk);
    },
    async set(items) {
      if (setDelayMs > 0) await sleep(setDelayMs);
      if (failNextSet) {
        const msg = failNextSet;
        failNextSet = null;
        throw new Error(msg);
      }
      const changes: Record<string, { oldValue?: unknown; newValue?: unknown }> = {};
      for (const [k, v] of Object.entries(items)) {
        const oldValue = k in disk ? structuredClone(disk[k]) : undefined;
        const newValue = structuredClone(v);
        disk[k] = newValue;
        changes[k] = { oldValue, newValue };
      }
      for (const fn of Array.from(listeners)) {
        fn(changes, 'local');
      }
    }
  };

  const storageEvents: StorageEventsAdapter = {
    addListener(cb) {
      listeners.add(cb);
    },
    removeListener(cb) {
      listeners.delete(cb);
    }
  };

  return {
    disk,
    listeners,
    storageArea,
    storageEvents,
    setFailNextGet(msg: string) {
      failNextGet = msg;
    },
    setFailNextSet(msg: string) {
      failNextSet = msg;
    },
    setCorruptReadBackOnce() {
      corruptReadBackOnce = true;
    },
    setDelays(opts: { getMs?: number; setMs?: number }) {
      getDelayMs = opts.getMs ?? 0;
      setDelayMs = opts.setMs ?? 0;
    }
  };
}

describe('JobShield 2.0 Phase 1: LocalStore 持久化可靠性、回读校验、生命周期与偏好表单闭环', () => {
  beforeEach(() => {
    document.head.innerHTML = '';
    document.body.innerHTML = '';
  });

  it('区分正式 Chrome 持久化环境与测试内存环境，保存偏好成功后执行回读校验并在刷新后完整恢复', async () => {
    const memoryStore = new LocalStore();
    expect(memoryStore.getBackendMode()).toBe('memory');

    const bus = createMockChromeStorageBus();
    const storeA = new LocalStore({
      storageArea: bus.storageArea,
      storageEvents: bus.storageEvents
    });
    expect(storeA.getBackendMode()).toBe('chrome_storage');

    const saved = await storeA.updateUserPreferences({
      expectedSalaryMin: 20,
      expectedSalaryMax: 35,
      expectedCities: ['杭州', '上海'],
      targetRoles: ['前端开发'],
      employmentTypes: ['full_time'],
      workArrangements: ['remote'],
      focusKeywords: ['TypeScript', 'React'],
      excludedKeywords: ['外包']
    });

    expect(saved.employmentTypes).toEqual(['full_time']);
    expect(saved.workArrangements).toEqual(['remote']);

    // 模拟页面刷新：新建独立 Store 实例并 hydrate() 恢复之前保存的偏好
    const storeAfterRefresh = new LocalStore({
      storageArea: bus.storageArea,
      storageEvents: bus.storageEvents
    });
    await storeAfterRefresh.hydrate();

    const restored = storeAfterRefresh.getUserPreferences();
    expect(restored.expectedSalaryMin).toBe(20);
    expect(restored.expectedSalaryMax).toBe(35);
    expect(restored.expectedCities).toEqual(['杭州', '上海']);
    expect(restored.employmentTypes).toEqual(['full_time']);
    expect(restored.workArrangements).toEqual(['remote']);
    expect(restored.focusKeywords).toEqual(['TypeScript', 'React']);
    expect(restored.weights.keywords).toBe(DEFAULT_DIMENSION_WEIGHTS.keywords);

    storeA.dispose();
    storeAfterRefresh.dispose();
  });

  it('持久化失败或回读不一致时必须返回明确错误，且严禁提前污染内存状态或误发通知', async () => {
    const bus = createMockChromeStorageBus();
    const store = new LocalStore({
      storageArea: bus.storageArea,
      storageEvents: bus.storageEvents
    });

    await store.updateUserPreferences({ expectedCities: ['厦门'] });
    let notifyCount = 0;
    store.subscribe(() => {
      notifyCount++;
    });

    // 1. 模拟底层存储写入失败（如 QUOTA_BYTES 超限）
    bus.setFailNextSet('QUOTA_BYTES quota exceeded');
    await expect(
      store.updateUserPreferences({ expectedCities: ['深圳'] })
    ).rejects.toThrow(StorageOperationError);

    // 内存状态必须仍保持上一次成功的“厦门”，且未发出错误通知
    expect(store.getUserPreferences().expectedCities).toEqual(['厦门']);
    expect(notifyCount).toBe(0);

    // 2. 模拟写入返回但回读数据被截断/不一致
    bus.setCorruptReadBackOnce();
    await expect(
      store.updateUserPreferences({ expectedCities: ['北京'] })
    ).rejects.toThrow(/回读验证失败/);
    expect(store.getUserPreferences().expectedCities).toEqual(['厦门']);
    expect(notifyCount).toBe(0);

    store.dispose();
  });

  it('hydrate 读取失败（含回调模式 chrome.runtime.lastError）必须显式报错，绝不静默伪装成功', async () => {
    const bus = createMockChromeStorageBus();
    bus.setFailNextGet('Storage IO corrupted');
    const store = new LocalStore({
      storageArea: bus.storageArea,
      storageEvents: bus.storageEvents
    });

    await expect(store.hydrate()).rejects.toThrow(/读取本地存储失败/);
    expect(store.isHydrated()).toBe(false);
    store.dispose();

    // 验证传统回调签名 + chrome.runtime.lastError 检查
    const g = globalThis as unknown as { chrome?: unknown };
    const prevChrome = g.chrome;
    try {
      g.chrome = {
        runtime: { lastError: { message: 'Extension context invalidated' } }
      };
      const callbackStyleArea: StorageAreaAdapter = {
        get(_keys, cb) {
          cb?.({});
        },
        set(_items, cb) {
          cb?.();
        }
      };
      const cbStore = new LocalStore({ storageArea: callbackStyleArea });
      await expect(cbStore.hydrate()).rejects.toThrow(/Extension context invalidated/);
      await expect(
        cbStore.updateUserPreferences({ expectedCities: ['广州'] })
      ).rejects.toThrow(/Extension context invalidated/);
      cbStore.dispose();
    } finally {
      g.chrome = prevChrome;
    }
  });

  it('兼容 V1 旧版存储数据（workTypes 迁移为 employmentTypes + workArrangements，部分字段缺失不丢配置）', async () => {
    const bus = createMockChromeStorageBus({
      userPreferences: {
        expectedSalaryMin: 15,
        expectedCities: ['杭州'],
        workTypes: ['full_time', 'remote'],
        // 模拟旧数据缺失 excludedKeywords / schemaVersion / workArrangements / 部分 weights
        weights: {
          salary: 1.4
        }
      }
    });

    const store = new LocalStore({
      storageArea: bus.storageArea,
      storageEvents: bus.storageEvents
    });
    await store.hydrate();

    const migrated = store.getUserPreferences();
    expect(migrated.expectedSalaryMin).toBe(15);
    expect(migrated.expectedCities).toEqual(['杭州']);
    expect(migrated.employmentTypes).toEqual(['full_time']);
    expect(migrated.workArrangements).toEqual(['remote']);
    expect(migrated.excludedKeywords).toEqual([]);
    expect(migrated.weights.salary).toBe(1.4);
    expect(migrated.weights.keywords).toBe(DEFAULT_DIMENSION_WEIGHTS.keywords);

    store.dispose();
  });

  it('连续并发保存严格串行不竞争，且慢速旧 hydrate 绝不覆盖期间新提交的偏好', async () => {
    const bus = createMockChromeStorageBus({
      userPreferences: {
        expectedCities: ['旧城市_磁盘初始值'],
        targetRoles: ['旧岗位']
      }
    });
    bus.setDelays({ getMs: 45, setMs: 15 });

    const store = new LocalStore({
      storageArea: bus.storageArea,
      storageEvents: bus.storageEvents
    });

    // 启动慢速 hydrate 读取的同时，用户立即连续发起两次偏好保存
    const hydratePromise = store.hydrate();
    const save1 = store.updateUserPreferences({ expectedCities: ['第一次点击城市'] });
    const save2 = store.updateUserPreferences({
      expectedCities: ['第二次最终城市'],
      targetRoles: ['资深前端']
    });

    await Promise.all([hydratePromise, save1, save2]);

    // 最终结果必须是第二次保存的新偏好，既没被第一次并发覆盖，也没被慢速旧 hydrate 回滚
    expect(store.getUserPreferences().expectedCities).toEqual(['第二次最终城市']);
    expect(store.getUserPreferences().targetRoles).toEqual(['资深前端']);

    store.dispose();
  });

  it('多个 Store 实例实时同步，且面板 unmount 与运行时 stop 彻底清理所有订阅监听器', async () => {
    const bus = createMockChromeStorageBus();
    const popupStore = new LocalStore({
      storageArea: bus.storageArea,
      storageEvents: bus.storageEvents
    });
    const contentStore = new LocalStore({
      storageArea: bus.storageArea,
      storageEvents: bus.storageEvents
    });

    await Promise.all([popupStore.hydrate(), contentStore.hydrate()]);
    expect(bus.listeners.size).toBe(2);

    let contentNotified = 0;
    const unsubCustom = contentStore.subscribe((keys) => {
      if (keys.includes('userPreferences')) contentNotified++;
    });

    // Popup 保存偏好 -> Content Store 自动同步更新
    await popupStore.updateUserPreferences({
      expectedCities: ['苏州'],
      employmentTypes: ['full_time'],
      workArrangements: ['hybrid']
    });

    expect(contentNotified).toBe(1);
    expect(contentStore.getUserPreferences().expectedCities).toEqual(['苏州']);
    expect(contentStore.getUserPreferences().workArrangements).toEqual(['hybrid']);

    // 验证面板挂载与卸载订阅清理
    document.body.innerHTML = `<div id="panel-host"></div><ul class="rec-job-list"></ul>`;
    const panelHost = document.getElementById('panel-host')!;
    const wl = new WhitelistManager(popupStore);
    const hide = new HideController();
    const restore = new RestoreController(popupStore, hide, wl);

    const beforeSubs = popupStore.getSubscriberCount();
    const handle = mountControlPanel(panelHost, {
      store: popupStore,
      restoreController: restore,
      whitelistManager: wl
    });
    expect(popupStore.getSubscriberCount()).toBe(beforeSubs + 1);
    handle.unmount();
    expect(popupStore.getSubscriberCount()).toBe(beforeSubs);

    // 验证页面运行时启动与停止清理
    const runtime = new JobShieldRuntime({
      doc: document,
      store: contentStore,
      mountToolbar: true,
      observeMutations: true
    });
    await runtime.start();
    expect(contentStore.getSubscriberCount()).toBeGreaterThan(1);

    unsubCustom();
    runtime.stop();
    expect(contentStore.getSubscriberCount()).toBe(0);
    expect(document.getElementById('jobshield-floating-toolbar-host')).toBeNull();

    popupStore.dispose();
    contentStore.dispose();
    expect(bus.listeners.size).toBe(0);
  });

  it('求职偏好表单 UI：隐藏 8 项复杂权重框、支持保存期间防重复点击、支持“远程+全职”同时勾选且动态刷新不丢失未提交草稿', async () => {
    const bus = createMockChromeStorageBus();
    bus.setDelays({ setMs: 40 });
    const store = new LocalStore({
      storageArea: bus.storageArea,
      storageEvents: bus.storageEvents
    });

    document.body.innerHTML = `<div id="tab3"></div>`;
    const container = document.getElementById('tab3')!;
    renderJobDiscoveryTab(container, store, []);

    // 1. 普通用户界面不暴露任何 weight_* 输入框
    expect(container.querySelectorAll('input[name^="weight_"]')).toHaveLength(0);

    // 2. 同时勾选“全职”与“远程/居家”，填入薪资与技能，连续快速触发两次 submit
    container.querySelector<HTMLInputElement>('[data-testid="pref-salary-min"]')!.value = '18';
    container.querySelector<HTMLInputElement>('[data-testid="pref-salary-max"]')!.value = '32';
    container.querySelector<HTMLInputElement>('[data-testid="pref-cities"]')!.value = '杭州';
    container.querySelector<HTMLInputElement>('[data-testid="pref-roles"]')!.value = '前端工程师';
    container.querySelector<HTMLInputElement>('[data-testid="pref-focus-keywords"]')!.value =
      'TypeScript，Vite';
    container.querySelector<HTMLInputElement>('[data-testid="pref-employment-full_time"]')!.checked =
      true;
    container.querySelector<HTMLInputElement>('[data-testid="pref-arrangement-remote"]')!.checked =
      true;

    const form = container.querySelector<HTMLFormElement>('[data-testid="preference-form"]')!;
    const saveBtn = container.querySelector<HTMLButtonElement>(
      '[data-testid="save-preferences-btn"]'
    )!;

    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    // 保存进行中按钮已禁用，重复提交被安全忽略
    expect(saveBtn.disabled).toBe(true);
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

    await new Promise((r) => setTimeout(r, 120));
    expect(saveBtn.disabled).toBe(false);
    expect(
      container.querySelector('[data-testid="preference-save-status"]')?.textContent
    ).toContain('偏好已保存');

    const committed = store.getUserPreferences();
    expect(committed.employmentTypes).toEqual(['full_time']);
    expect(committed.workArrangements).toEqual(['remote']);
    expect(committed.weights.keywords).toBe(DEFAULT_DIMENSION_WEIGHTS.keywords);

    // 3. 用户继续在输入框输入未提交草稿时，外部新岗位动态加载触发重渲染不会清空草稿
    const roleInput = container.querySelector<HTMLInputElement>('[data-testid="pref-roles"]')!;
    roleInput.value = '正在编辑尚未点击保存的新目标岗位';
    renderJobDiscoveryTab(container, store, []);
    expect(
      container.querySelector<HTMLInputElement>('[data-testid="pref-roles"]')!.value
    ).toBe('正在编辑尚未点击保存的新目标岗位');

    store.dispose();
  });
});
