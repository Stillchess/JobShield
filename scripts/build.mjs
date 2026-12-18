import { build } from 'vite';
import { execSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, existsSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, '..');
const distDir = resolve(root, 'dist');

const pkgJson = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'));
const manifestJson = JSON.parse(readFileSync(resolve(root, 'manifest.json'), 'utf8'));

const productVersion = String(pkgJson.version ?? '').trim();
const manifestVersion = String(manifestJson.version ?? '').trim();

if (!productVersion || !manifestVersion) {
  throw new Error('Build aborted: package.json or manifest.json is missing version.');
}
if (productVersion !== manifestVersion) {
  throw new Error(
    `Build aborted: version mismatch between package.json (${productVersion}) and manifest.json (${manifestVersion}).`
  );
}

function resolveGitCommit() {
  try {
    const hash = execSync('git rev-parse --short=12 HEAD', {
      cwd: root,
      stdio: ['ignore', 'pipe', 'ignore']
    })
      .toString()
      .trim();
    if (!hash) return 'unknown';
    const dirty = execSync('git status --porcelain', {
      cwd: root,
      stdio: ['ignore', 'pipe', 'ignore']
    })
      .toString()
      .trim();
    return dirty ? `${hash}-dirty` : hash;
  } catch {
    return 'unknown';
  }
}

const gitCommit = resolveGitCommit();
const buildTimestamp = new Date().toISOString();

const buildDefines = {
  __JOBSHIELD_PRODUCT_VERSION__: JSON.stringify(productVersion),
  __JOBSHIELD_MANIFEST_VERSION__: JSON.stringify(manifestVersion),
  __JOBSHIELD_GIT_COMMIT__: JSON.stringify(gitCommit),
  __JOBSHIELD_BUILD_TIMESTAMP__: JSON.stringify(buildTimestamp)
};

if (existsSync(distDir)) {
  rmSync(distDir, { recursive: true, force: true });
}
mkdirSync(distDir, { recursive: true });

// 1. Build Extension Popup / Control Panel HTML & JS
await build({
  root,
  base: './',
  define: buildDefines,
  build: {
    outDir: distDir,
    emptyOutDir: false,
    rollupOptions: {
      input: {
        panel: resolve(root, 'src/ui/panel/index.html')
      }
    }
  }
});

// 2. Build Content Script as self-contained IIFE for MV3 compatibility
await build({
  root,
  define: buildDefines,
  build: {
    outDir: distDir,
    emptyOutDir: false,
    lib: {
      entry: resolve(root, 'src/content/index.ts'),
      name: 'JobShieldContent',
      formats: ['iife'],
      fileName: () => 'content.js'
    },
    rollupOptions: {
      output: {
        extend: true
      }
    }
  }
});

// 3. Build Background Service Worker as self-contained bundle
await build({
  root,
  define: buildDefines,
  build: {
    outDir: distDir,
    emptyOutDir: false,
    lib: {
      entry: resolve(root, 'src/background/service-worker.ts'),
      name: 'JobShieldSW',
      formats: ['iife'],
      fileName: () => 'service-worker.js'
    }
  }
});

writeFileSync(resolve(distDir, 'manifest.json'), JSON.stringify(manifestJson, null, 2) + '\n', 'utf8');

const buildReport = {
  productVersion,
  manifestVersion,
  gitCommit,
  buildTimestamp,
  loadDirectory: distDir,
  entries: ['manifest.json', 'content.js', 'service-worker.js', 'src/ui/panel/index.html']
};
writeFileSync(resolve(distDir, 'build-report.json'), JSON.stringify(buildReport, null, 2) + '\n', 'utf8');

console.log(
  `JobShield MV3 extension built successfully in dist/ | version=${productVersion} | manifest=${manifestVersion} | commit=${gitCommit} | time=${buildTimestamp}`
);
