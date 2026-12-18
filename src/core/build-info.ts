import pkgJson from '../../package.json';

declare const __JOBSHIELD_PRODUCT_VERSION__: string | undefined;
declare const __JOBSHIELD_MANIFEST_VERSION__: string | undefined;
declare const __JOBSHIELD_GIT_COMMIT__: string | undefined;
declare const __JOBSHIELD_BUILD_TIMESTAMP__: string | undefined;

/** 单一版本回退源直接取自 package.json（构建时由 scripts/build.mjs 强制核对 manifest.json 一致性后注入） */
export const FALLBACK_VERSION: string = pkgJson.version;

export interface BuildInfo {
  productVersion: string;
  manifestVersion: string;
  gitCommit: string;
  buildTimestamp: string;
}

function readDefinedString(val: string | undefined, fallback: string): string {
  return typeof val === 'string' && val.trim().length > 0 ? val.trim() : fallback;
}

function readRuntimeManifestVersion(compiledManifestVersion: string): string {
  try {
    if (typeof chrome !== 'undefined' && typeof chrome.runtime?.getManifest === 'function') {
      const runtimeVer = chrome.runtime.getManifest()?.version;
      if (typeof runtimeVer === 'string' && runtimeVer.trim().length > 0) {
        return runtimeVer.trim();
      }
    }
  } catch {
    // 若当前扩展上下文已失效，回退至编译期同步校验过的 manifestVersion
  }
  return compiledManifestVersion;
}

/**
 * 获取统一版本与构建追踪信息：
 * - 由 scripts/build.mjs 在打包时校验 package.json 与 manifest.json 一致性后注入
 * - 在未经过 Vite 构建注入的测试环境中，gitCommit 与 buildTimestamp 严格返回 'unknown'，绝不伪造
 */
export function getBuildInfo(): BuildInfo {
  const productVersion = readDefinedString(
    typeof __JOBSHIELD_PRODUCT_VERSION__ !== 'undefined'
      ? __JOBSHIELD_PRODUCT_VERSION__
      : undefined,
    FALLBACK_VERSION
  );
  const compiledManifestVersion = readDefinedString(
    typeof __JOBSHIELD_MANIFEST_VERSION__ !== 'undefined'
      ? __JOBSHIELD_MANIFEST_VERSION__
      : undefined,
    FALLBACK_VERSION
  );
  const manifestVersion = readRuntimeManifestVersion(compiledManifestVersion);
  const gitCommit = readDefinedString(
    typeof __JOBSHIELD_GIT_COMMIT__ !== 'undefined' ? __JOBSHIELD_GIT_COMMIT__ : undefined,
    'unknown'
  );
  const buildTimestamp = readDefinedString(
    typeof __JOBSHIELD_BUILD_TIMESTAMP__ !== 'undefined'
      ? __JOBSHIELD_BUILD_TIMESTAMP__
      : undefined,
    'unknown'
  );

  return {
    productVersion,
    manifestVersion,
    gitCommit,
    buildTimestamp
  };
}
