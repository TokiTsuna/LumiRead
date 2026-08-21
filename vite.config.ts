import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react()],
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
