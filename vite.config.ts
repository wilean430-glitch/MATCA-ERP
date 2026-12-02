import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react(), {
    name: 'matca-offline-shell',
    enforce: 'post',
    generateBundle: {
      order: 'post',
      handler(_, bundle) {
        // Vite may remove CSS-only chunks and finalize import hashes before this hook.
        const assets = Object.keys(bundle).filter(file => /\.(js|css|woff2?)$/.test(file)).map(file => '/' + file);
        const source = readFileSync(fileURLToPath(new URL('./public/sw.js', import.meta.url)), 'utf8')
          .replace('const BUILD_ASSETS = [];', `const BUILD_ASSETS = ${JSON.stringify(assets)};`);
        this.emitFile({ type: 'asset', fileName: 'sw.js', source });
      },
    },
  }],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    host: '0.0.0.0',
    port: 5173,
  },
  preview: {
    host: '0.0.0.0',
    port: 4173,
  },
});
