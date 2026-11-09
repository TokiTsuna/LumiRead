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
      output: {
        /**
         * B-20：Mermaid 不再列入 manualChunks。object 形式会把 Vite 的 preload
         * helper 归入 diagram chunk，导致入口静态 import diagram chunk，
         * index.html 反而 modulepreload 了本应懒加载的 Mermaid（实测 721kB）。
         * 交给 Rollup 自动切分后，Mermaid 保持纯动态 chunk；KaTeX 仍固定为
         * math chunk，但其动态 import 无内部动态依赖，不会被首屏引用。
         */
        manualChunks: {
          vendor: ['react', 'react-dom'],
          markdown: ['marked', 'marked-highlight', 'highlight.js', 'dompurify'],
          math: ['katex'],
          epub: ['jszip', 'idb'],
          icons: ['lucide-react'],
        },
      },
    },
  },
});
