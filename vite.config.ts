import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import electron from 'vite-plugin-electron';
import renderer from 'vite-plugin-electron-renderer';
import path from 'path';

function devCspPlugin() {
  return {
    name: 'dev-csp-plugin',
    apply: 'serve' as const,
    transformIndexHtml(html: string) {
      // Development-only relaxations, mirroring the production CSP in index.html:
      // 1. 'unsafe-inline' in script-src for Vite HMR / React Fast Refresh preamble
      // 2. ws:/http: in connect-src so the HMR websocket and dev server work
      //    regardless of which LAN host the dev server is reached through
      //    (server.host is enabled). Production stays strict: connect-src 'self'.
      return html
        .replace(/script-src 'self';/i, "script-src 'self' 'unsafe-inline';")
        .replace(/connect-src 'self';/i, "connect-src 'self' ws: http:;");
    },
  };
}

// https://vitejs.dev/config/
//
// 测试运行（`npm test` → vite-node）只需要 TS/TSX 转译，不需要 Electron 开发服务器
// 的插件链。vite-plugin-electron 在 serve 命令下会注册文件监听器；Windows 上
// chokidar 对瞬时临时目录执行 fs.watch 可能抛 EBUSY（异步 unhandledRejection 会让
// 全绿的测试进程以 exit 1 结束）。vite-node 默认的 `server.watch: null` 管不到插件
// 自己创建的 watcher，因此在 vite-node 运行中跳过 Electron 插件。
const isViteNodeRun = process.argv.some(arg => /vite-node/i.test(arg));

export default defineConfig({
  plugins: isViteNodeRun
    ? [devCspPlugin(), react()]
    : [
        devCspPlugin(),
        react(),
        electron([
      {
        entry: 'electron/main.ts',
        vite: {
          build: {
            outDir: 'dist-electron',
            rollupOptions: {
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
    ]),
    renderer(),
  ],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    port: 5173,
    host: true,
  },
  build: {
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
        // Keep Mermaid and KaTeX lazy. Explicitly group the large synchronous
        // parser dependencies without raising the existing 700 kB budget.
        manualChunks(id) {
          const moduleId = id.replace(/\\/g, '/');
          if (moduleId.includes('commonjsHelpers') || moduleId.includes('vite/preload-helper')) return 'vendor';
          if (!moduleId.includes('/node_modules/') || /\.css(?:\?|$)/.test(moduleId)) return;
          const language = moduleId.match(/\/highlight\.js\/lib\/languages\/([^/]+)/)?.[1];
          if (language) return language[0] < 'n' ? 'syntax-languages-a-m' : 'syntax-languages-n-z';
          if (moduleId.includes('/highlight.js/')) return 'syntax-core';
          if (/\/(react|react-dom|scheduler)\//.test(moduleId)) return 'vendor';
          if (/\/(marked|marked-highlight|dompurify)\//.test(moduleId)) return 'markdown';
          if (/\/(iconv-lite|jschardet|safer-buffer)\//.test(moduleId)) return 'encoding';
          if (moduleId.includes('/yaml/')) return 'yaml';
          if (moduleId.includes('/zod/')) return 'schema';
          if (moduleId.includes('/katex/')) return 'math';
          if (/\/(jszip|idb)\//.test(moduleId)) return 'epub';
          if (moduleId.includes('/lucide-react/')) return 'icons';
        },
      },
    },
  },
});
