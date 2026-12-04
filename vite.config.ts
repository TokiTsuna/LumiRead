import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import electron from 'vite-plugin-electron';
import path from 'path';
import { readBuildMetadata } from './scripts/prepare-channel-meta.mjs';

const LAZY_CHUNK = /plugin-|pluginDb|SettingsExtensionsTab|NetworkDisclaimerModal/i;

function isDesktopPluginModule(id: string): boolean {
  return id.replace(/\\/g, '/').includes('/electron/network/');
}

function isLazyPluginModule(id: string): boolean {
  return (
    isDesktopPluginModule(id) || /\/src\/plugins\/(?!registry\.ts$)/.test(id.replace(/\\/g, '/'))
  );
}

function pluginChunkBoundary() {
  return {
    name: 'plugin-chunk-boundary',
    apply: 'build' as const,
    generateBundle: {
      order: 'post' as const,
      handler(_options: unknown, bundle: import('rollup').OutputBundle) {
        const visited = new Set<string>();
        function assertEager(filename: string): void {
          if (visited.has(filename)) return;
          visited.add(filename);
          if (LAZY_CHUNK.test(path.basename(filename))) {
            throw new Error(`Plugin chunk is statically loaded: ${filename}`);
          }
          const asset = bundle[filename];
          if (asset?.type === 'chunk') {
            if (asset.moduleIds.some(isLazyPluginModule)) {
              throw new Error(`Plugin code is statically loaded: ${filename}`);
            }
            asset.imports.forEach(assertEager);
          }
        }
        for (const asset of Object.values(bundle)) {
          if (asset.type === 'chunk' && asset.isEntry) assertEager(asset.fileName);
        }
      },
    },
  };
}

function devCspPlugin() {
  return {
    name: 'dev-csp-plugin',
    apply: 'serve' as const,
    transformIndexHtml(html: string) {
      // Development-only relaxations, mirroring the production CSP in index.html:
      // 1. 'unsafe-inline' in script-src for Vite HMR / React Fast Refresh preamble
      // 2. Allow the loopback HMR websocket. Production keeps the strict CSP.
      return html
        .replace(/script-src 'self';/i, "script-src 'self' 'unsafe-inline';")
        .replace(/connect-src ([^;]+);/i, 'connect-src $1 ws://127.0.0.1:*;');
    },
  };
}

export default defineConfig(({ command, mode }) => ({
  base: './',
  // Vite's web dev server and vite-node do not start an Electron process.
  plugins: [
    devCspPlugin(),
    pluginChunkBoundary(),
    react(),
    ...(command === 'build' || mode === 'electron'
      ? electron([
          {
            entry: 'electron/main.ts',
            vite: {
              plugins: [pluginChunkBoundary()],
              define: {
                __LUMIREAD_BUILD_META__: JSON.stringify(readBuildMetadata()),
                __LUMIREAD_UPDATE_PUBLIC_KEY__: JSON.stringify(
                  process.env.LUMIREAD_UPDATE_PUBLIC_KEY?.trim() ?? '',
                ),
              },
              build: {
                outDir: 'dist-electron',
                emptyOutDir: command === 'build',
                rollupOptions: {
                  // Keep the synchronous main bundle at main.js so the budget measures the entry code.
                  preserveEntrySignatures: false,
                  output: {
                    chunkFileNames(chunk) {
                      return chunk.moduleIds.some(isDesktopPluginModule)
                        ? 'plugin-[name]-[hash].js'
                        : '[name]-[hash].js';
                    },
                  },
                  onwarn(warning, defaultWarn) {
                    if (warning.code === 'UNKNOWN_OPTION' && warning.message.includes('platform')) {
                      return;
                    }
                    defaultWarn(warning);
                  },
                },
              },
            },
          },
          {
            entry: 'electron/preload.ts',
            onstart(options) {
              options.reload();
            },
            vite: {
              build: {
                minify: false,
                outDir: 'dist-electron',
                // package.json has "type": "module", so vite-plugin-electron defaults the
                // preload build to the ES lib format and would name it preload.cjs anyway.
                // A sandboxed preload must be CommonJS, so disable lib mode for this
                // sub-build and let plain rollupOptions emit preload.cjs as CJS.
                lib: false,
                rollupOptions: {
                  input: 'electron/preload.ts',
                  external: ['electron'],
                  onwarn(warning, defaultWarn) {
                    if (warning.code === 'UNKNOWN_OPTION' && warning.message.includes('platform')) {
                      return;
                    }
                    defaultWarn(warning);
                  },
                  output: {
                    format: 'cjs',
                    exports: 'auto',
                    entryFileNames: 'preload.cjs',
                    inlineDynamicImports: true,
                  },
                },
              },
            },
          },
        ])
      : []),
  ],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  worker: { format: 'es' },
  server: {
    port: 5173,
    host: '127.0.0.1',
  },
  build: {
    manifest: true,
    // B-20：首屏预算由 scripts/assert-first-screen-budget.mjs 在 CI 中强制。
    // 单 chunk 告警阈值同步收紧到 700kB（KaTeX/Mermaid 已改为按需动态加载）。
    chunkSizeWarningLimit: 700,
    rollupOptions: {
      onwarn(warning, defaultWarn) {
        // Zod's prose mentions the PURE marker without annotating a call.
        // Rollup safely removes these two explanatory comments; preserve every
        // other annotation warning, including real misplaced call annotations.
        if (
          warning.code === 'INVALID_ANNOTATION' &&
          /node_modules[\\/]zod[\\/]v4[\\/]core[\\/](regexes|util)\.js$/.test(warning.id ?? '') &&
          (warning.message.includes('Anchors a pattern source.') ||
            warning.message.includes('Wrapped in a `@__PURE__` IIFE:'))
        )
          return;
        defaultWarn(warning);
      },
      output: {
        onlyExplicitManualChunks: true,
        // Separate eager storage/sanitization from the lazy format engines.
        manualChunks(id) {
          const moduleId = id.replace(/\\/g, '/');
          if (moduleId.endsWith('/html-archive-sanitize.ts')) return 'html-archive-sanitize';
          if (
            /\/(?:renderHtmlArchive|htmlArchiveMime)\.ts$|\/node_modules\/parse5\//.test(moduleId)
          )
            return 'html-archive';
          if (moduleId.endsWith('/utils/chineseScript.ts')) return 'cjk-script';
          if (moduleId.includes('commonjsHelpers') || moduleId.includes('vite/preload-helper'))
            return 'vendor';
          if (!moduleId.includes('/node_modules/') || /\.css(?:\?|$)/.test(moduleId)) return;
          const language = moduleId.match(
            /\/highlight\.js\/(?:lib|es)\/languages\/([^/]+?)\.js(?:\?|$)/,
          )?.[1];
          if (language) return 'syntax-' + language;
          if (moduleId.includes('/highlight.js/')) return 'syntax-core';
          if (/\/(react|react-dom|scheduler)\//.test(moduleId)) return 'vendor';
          if (moduleId.includes('/dompurify/')) return 'sanitize';
          if (moduleId.includes('/marked/')) return 'markdown-engine';
          if (moduleId.includes('/jschardet/')) return 'encoding';
          if (moduleId.includes('/yaml/')) return 'yaml';
          if (moduleId.includes('/zod/')) return 'schema';
          if (moduleId.includes('/@material/material-color-utilities/')) return 'm3e-color';
          if (moduleId.includes('/katex/')) return 'math';
          if (moduleId.includes('/jszip/')) return 'epub';
          if (moduleId.includes('/idb/')) return 'storage';
          if (moduleId.includes('/lucide-react/')) return 'icons';
        },
      },
    },
  },
}));
