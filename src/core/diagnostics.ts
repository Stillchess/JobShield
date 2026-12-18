// Only fixed vocabulary and validated build tokens cross the extension boundary. Never serialize raw error messages, page text, or URLs.
import { getBuildInfo } from './build-info';

const modules = ['worker', 'content', 'panel', 'storage', 'observer', 'runtime'] as const;
const events = [
  'start',
  'stop',
  'duplicate',
  'route',
  'failure',
  'rejection',
  'bind',
  'unbind',
  'installed',
  'startup'
] as const;
const phases = [
  'init',
  'hydrate',
  'scan',
  'write',
  'ready',
  'watch',
  'navigate',
  'pagehide',
  'dispose',
  'onMessage',
  'sendResponse',
  'sendMessage',
  'query',
  'action',
  'change',
  'ui',
  'promise',
  'identity'
] as const;
const routes = ['jobs', 'chat', 'detail', 'home', 'other', 'popup', 'worker'] as const;
const kinds = ['Error', 'TypeError', 'RangeError', 'DOMException', 'Unknown', ''] as const;
const lifecycleStates = [
  'starting',
  'active',
  'degraded',
  'stopped',
  'invalidated',
  'duplicate_ignored'
] as const;

export type Module = (typeof modules)[number];
export type EventName = (typeof events)[number];
export type Phase = (typeof phases)[number];
export type Route = (typeof routes)[number];
export type Kind = (typeof kinds)[number];
export type LifecycleState = (typeof lifecycleStates)[number];

export const LOG_KEY = 'jobshieldDiagnosticsV1';
export const LIMIT = 160;

export interface Entry {
  time: number;
  module: Module;
  event: EventName;
  phase: Phase;
  route: Route;
  errorName: Kind;
  invalidated: boolean;
  productVersion: string;
  manifestVersion: string;
  gitCommit: string;
  buildTimestamp: string;
}

const scriptContexts = ['worker', 'popup', 'content'] as const;
export type ScriptContext = (typeof scriptContexts)[number];

export interface DiagnosticReportRecord {
  time: number;
  productVersion: string;
  manifestVersion: string;
  buildTimestamp: string;
  gitCommit: string;
  scriptContext: ScriptContext;
  module: Module;
  eventType: EventName;
  callStage: Phase;
  route: Route;
  lifecycleState: LifecycleState;
  errorName: Kind;
  errorSummary: string;
  contextInvalidated: boolean;
}

export interface DiagnosticReport {
  version: 2;
  productVersion: string;
  manifestVersion: string;
  extensionVersion: string;
  scriptVersion: string;
  buildTimestamp: string;
  gitCommit: string;
  exportedAt: string;
  records: DiagnosticReportRecord[];
}

const VERSION_TOKEN_RE = /^(unknown|[0-9A-Za-z._+-]{1,24})$/;
const COMMIT_TOKEN_RE = /^(unknown|[0-9a-fA-F]{7,64}(-dirty)?)$/;
const TIMESTAMP_TOKEN_RE = /^(unknown|\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z)$/;

function sanitizeBuildToken(raw: unknown, pattern: RegExp): string {
  if (typeof raw !== 'string') return 'unknown';
  const trimmed = raw.trim();
  return pattern.test(trimmed) ? trimmed : 'unknown';
}

function deriveLifecycleState(entry: Pick<Entry, 'event' | 'phase' | 'invalidated'>): LifecycleState {
  if (entry.invalidated) return 'invalidated';
  if (
    entry.event === 'stop' ||
    entry.event === 'unbind' ||
    entry.phase === 'dispose' ||
    entry.phase === 'pagehide'
  ) {
    return 'stopped';
  }
  if (entry.event === 'start' || entry.event === 'installed' || entry.event === 'startup') {
    return 'starting';
  }
  if (entry.event === 'duplicate') {
    return 'duplicate_ignored';
  }
  if (entry.event === 'failure' || entry.event === 'rejection') {
    return 'degraded';
  }
  return 'active';
}

function deriveErrorSummary(entry: Pick<Entry, 'module' | 'phase' | 'errorName' | 'invalidated'>): string {
  if (entry.invalidated) return 'Extension context invalidated';
  if (entry.errorName) return `${entry.module}.${entry.phase} failed (${entry.errorName})`;
  return '';
}

function validate(v: unknown): Entry | null {
  if (!v || typeof v !== 'object') return null;
  const candidate = v as Partial<Entry>;
  const { time, module, event, phase, route, errorName, invalidated } = candidate;
  if (
    typeof time !== 'number' ||
    !Number.isSafeInteger(time) ||
    !module ||
    !modules.includes(module) ||
    !event ||
    !events.includes(event) ||
    !phase ||
    !phases.includes(phase) ||
    !route ||
    !routes.includes(route) ||
    errorName === undefined ||
    !kinds.includes(errorName) ||
    typeof invalidated !== 'boolean'
  ) {
    return null;
  }

  return {
    time,
    module,
    event,
    phase,
    route,
    errorName,
    invalidated,
    productVersion: sanitizeBuildToken(candidate.productVersion, VERSION_TOKEN_RE),
    manifestVersion: sanitizeBuildToken(candidate.manifestVersion, VERSION_TOKEN_RE),
    gitCommit: sanitizeBuildToken(candidate.gitCommit, COMMIT_TOKEN_RE),
    buildTimestamp: sanitizeBuildToken(candidate.buildTimestamp, TIMESTAMP_TOKEN_RE)
  };
}

export function bounded(input: unknown): Entry[] {
  return Array.isArray(input)
    ? input
        .slice(-LIMIT)
        .map(validate)
        .filter((v): v is Entry => v !== null)
    : [];
}

function deriveScriptContext(route: Route): ScriptContext {
  if (route === 'worker') return 'worker';
  if (route === 'popup') return 'popup';
  return 'content';
}

export function report(input: unknown): DiagnosticReport {
  const buildInfo = getBuildInfo();
  const safeProdVer = sanitizeBuildToken(buildInfo.productVersion, VERSION_TOKEN_RE);
  const safeManifestVer = sanitizeBuildToken(buildInfo.manifestVersion, VERSION_TOKEN_RE);
  return {
    version: 2,
    productVersion: safeProdVer,
    manifestVersion: safeManifestVer,
    extensionVersion: safeManifestVer,
    scriptVersion: safeProdVer,
    buildTimestamp: sanitizeBuildToken(buildInfo.buildTimestamp, TIMESTAMP_TOKEN_RE),
    gitCommit: sanitizeBuildToken(buildInfo.gitCommit, COMMIT_TOKEN_RE),
    exportedAt: new Date().toISOString(),
    records: bounded(input).map((r) => ({
      time: r.time,
      productVersion: r.productVersion,
      manifestVersion: r.manifestVersion,
      buildTimestamp: r.buildTimestamp,
      gitCommit: r.gitCommit,
      scriptContext: deriveScriptContext(r.route),
      module: r.module,
      eventType: r.event,
      callStage: r.phase,
      route: r.route,
      lifecycleState: deriveLifecycleState(r),
      errorName: r.errorName,
      errorSummary: deriveErrorSummary(r),
      contextInvalidated: r.invalidated
    }))
  };
}

export function invalidated(error: unknown): boolean {
  try {
    return /\bextension context invalidated\b/i.test(
      error instanceof Error ? error.message : String(error)
    );
  } catch {
    return false;
  }
}

function currentRoute(): Route {
  if (typeof location === 'undefined') return 'worker';
  if (location.protocol === 'chrome-extension:') {
    return typeof document === 'undefined' ? 'worker' : 'popup';
  }
  const path = location.pathname;
  return path === '/'
    ? 'home'
    : path.startsWith('/web/geek/jobs')
      ? 'jobs'
      : path.startsWith('/web/geek/chat')
        ? 'chat'
        : path.startsWith('/job_detail/')
          ? 'detail'
          : 'other';
}

let sink: ((e: Entry) => void) | undefined;
const memory: Entry[] = [];
/**
 * 标记已确认失效的 chrome.runtime 对象引用（熔断器）：
 * 一旦当前上下文已经失效，绝不再触碰 chrome.runtime.id / sendMessage，也不假设还能跨上下文写入最后一条日志。
 */
let deadRuntimeRef: object | null = null;

function markCurrentRuntimeDead(): void {
  try {
    if (typeof chrome !== 'undefined' && chrome.runtime && typeof chrome.runtime === 'object') {
      deadRuntimeRef = chrome.runtime;
    }
  } catch {
    // 读取 chrome.runtime 属性本身已抛出异常，无需继续访问
  }
}

function canUseExtensionRuntimeMessaging(): boolean {
  try {
    if (typeof chrome === 'undefined' || !chrome.runtime) return false;
    if (deadRuntimeRef !== null && chrome.runtime === deadRuntimeRef) return false;
    if (!chrome.runtime.id || typeof chrome.runtime.sendMessage !== 'function') {
      deadRuntimeRef = chrome.runtime;
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export const recent = (): Entry[] => memory.slice();

export function record(module: Module, event: EventName, phase: Phase, error?: unknown): void {
  try {
    const name = error instanceof Error ? error.name : '';
    const errorName: Kind =
      error === undefined
        ? ''
        : name === 'Error' ||
            name === 'TypeError' ||
            name === 'RangeError' ||
            name === 'DOMException'
          ? name
          : 'Unknown';
    const isInvalid = invalidated(error);
    const buildInfo = getBuildInfo();
    const entry: Entry = {
      time: Date.now(),
      module,
      event,
      phase,
      route: currentRoute(),
      errorName,
      invalidated: isInvalid,
      productVersion: sanitizeBuildToken(buildInfo.productVersion, VERSION_TOKEN_RE),
      manifestVersion: sanitizeBuildToken(buildInfo.manifestVersion, VERSION_TOKEN_RE),
      gitCommit: sanitizeBuildToken(buildInfo.gitCommit, COMMIT_TOKEN_RE),
      buildTimestamp: sanitizeBuildToken(buildInfo.buildTimestamp, TIMESTAMP_TOKEN_RE)
    };

    memory.push(entry);
    if (memory.length > LIMIT) memory.shift();

    if (isInvalid) {
      markCurrentRuntimeDead();
      return;
    }

    if (sink) {
      sink(entry);
    } else if (canUseExtensionRuntimeMessaging()) {
      const pending = chrome.runtime.sendMessage({ type: 'JS_DIAG', entry });
      if (pending && typeof pending.catch === 'function') {
        void pending.catch((sendErr: unknown) => {
          if (invalidated(sendErr)) {
            markCurrentRuntimeDead();
          }
        });
      }
    }
  } catch (err) {
    if (invalidated(err)) {
      markCurrentRuntimeDead();
    }
    // 失效上下文仅保留本地有界内存尾部，绝不向外抛出新异常
  }
}

const stops = new Set<() => void>();

export function failed(module: Module, phase: Phase, err: unknown): void {
  record(module, 'failure', phase, err);
  if (invalidated(err)) {
    markCurrentRuntimeDead();
    for (const stop of [...stops]) {
      try {
        stop();
      } catch {
        // 清理过程中忽略已关闭句柄
      }
    }
  }
}

export function uiError(e: unknown): void {
  failed('panel', 'ui', e);
}

export function watchErrors(target: EventTarget, module: Module, stop: () => void): () => void {
  const reject = (ev: Event) => {
    const reason = (ev as PromiseRejectionEvent).reason;
    record(module, 'rejection', 'promise', reason);
    if (invalidated(reason)) {
      markCurrentRuntimeDead();
      stop();
    }
  };
  stops.add(stop);
  target.addEventListener('unhandledrejection', reject);
  return () => {
    stops.delete(stop);
    target.removeEventListener('unhandledrejection', reject);
  };
}

// The MV3 worker serializes appends and clears across tabs. Storage changes never log themselves.
export function installDiagnostics(): void {
  let queue = Promise.resolve();
  function enqueue(entry: Entry | null) {
    const task = queue.then(async () => {
      const prev = entry ? bounded((await chrome.storage.local.get(LOG_KEY))[LOG_KEY]) : [];
      if (entry) prev.push(entry);
      await chrome.storage.local.set({ [LOG_KEY]: prev.slice(-LIMIT) });
    });
    queue = task.catch(() => {});
    return task;
  }
  sink = (e) => {
    void enqueue(e);
  };
  chrome.runtime.onMessage.addListener((msg, _sender, send) => {
    if (msg?.type === 'JS_DIAG') {
      const e = validate(msg.entry);
      if (e) void enqueue(e);
      return false;
    }
    if (msg?.type !== 'JS_DIAG_CLEAR' && msg?.type !== 'JS_DIAG_READ') return false;
    const result =
      msg.type === 'JS_DIAG_CLEAR'
        ? enqueue(null).then(() => [])
        : queue.then(async () => bounded((await chrome.storage.local.get(LOG_KEY))[LOG_KEY]));
    void result.then(
      (rows) => send({ rows }),
      () => send({ error: true })
    ).catch(() => {});
    return true;
  });
}

export async function diagnosticRows(clear = false): Promise<Entry[]> {
  if (!canUseExtensionRuntimeMessaging()) {
    if (clear) memory.length = 0;
    return recent();
  }
  try {
    const res = await chrome.runtime.sendMessage({
      type: clear ? 'JS_DIAG_CLEAR' : 'JS_DIAG_READ'
    });
    if (!Array.isArray(res?.rows)) throw new Error('Diagnostics unavailable');
    if (clear) memory.length = 0;
    return bounded(res.rows);
  } catch (err) {
    if (invalidated(err)) {
      markCurrentRuntimeDead();
      if (clear) memory.length = 0;
      return recent();
    }
    throw err;
  }
}
