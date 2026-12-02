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
                handler: function (_, bundle) {
                    // Vite may remove CSS-only chunks and finalize import hashes before this hook.
                    var assets = Object.keys(bundle).filter(function (file) { return /\.(js|css|woff2?)$/.test(file); }).map(function (file) { return '/' + file; });
                    var source = readFileSync(fileURLToPath(new URL('./public/sw.js', import.meta.url)), 'utf8')
                        .replace('const BUILD_ASSETS = [];', "const BUILD_ASSETS = ".concat(JSON.stringify(assets), ";"));
                    this.emitFile({ type: 'asset', fileName: 'sw.js', source: source });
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
