import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import electron from 'vite-plugin-electron';
import renderer from 'vite-plugin-electron-renderer';
import path from 'path';
import fs from 'fs';

function cjsPreloadPlugin() {
  return {
    name: 'cjs-preload-plugin',
    closeBundle() {
      const preloadPath = path.resolve(__dirname, 'dist-electron/preload.cjs');
      if (fs.existsSync(preloadPath)) {
        let content = fs.readFileSync(preloadPath, 'utf-8');
        // Replace any ESM imports of electron with CommonJS require
        content = content.replace(
          /import\s*\{\s*([^}]+)\s*\}\s*from\s*['"]electron['"];?/g,
          (_, imports) => {
            return `const { ${imports} } = require('electron');`;
          },
        );
        // Convert export default statements into direct execution calls
        content = content.replace(/export\s+default\s+([^;]+);?/g, '$1;');
        fs.writeFileSync(preloadPath, content, 'utf-8');
      }
    },
  };
}

function devCspPlugin() {
  return {
    name: 'dev-csp-plugin',
    apply: 'serve' as const,
    transformIndexHtml(html: string) {
      // In development mode only, permit 'unsafe-inline' in script-src for Vite HMR / React Fast Refresh preamble
      return html.replace(
        /content="default-src 'self'; script-src 'self';/i,
        "content=\"default-src 'self'; script-src 'self' 'unsafe-inline';",
      );
    },
  };
}

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [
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
            rollupOptions: {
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
          plugins: [cjsPreloadPlugin()],
        },
      },
    ]),
    cjsPreloadPlugin(),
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
    chunkSizeWarningLimit: 1200,
    rollupOptions: {
      output: {
        manualChunks: {
          vendor: ['react', 'react-dom'],
          markdown: ['marked', 'marked-highlight', 'highlight.js', 'dompurify'],
          math: ['katex'],
          diagram: ['mermaid'],
          epub: ['jszip', 'idb'],
          icons: ['lucide-react'],
        },
      },
    },
  },
});
