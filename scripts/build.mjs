import { build } from 'vite';
import { copyFileSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, '..');
const distDir = resolve(root, 'dist');

if (existsSync(distDir)) {
  rmSync(distDir, { recursive: true, force: true });
}
mkdirSync(distDir, { recursive: true });

// 1. Build Extension Popup / Control Panel HTML & JS
await build({
  root,
  base: './',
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

copyFileSync(resolve(root, 'manifest.json'), resolve(distDir, 'manifest.json'));
console.log('JobShield MV3 extension built successfully in dist/');
