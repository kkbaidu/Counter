import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  optimizeDeps: { exclude: ['@powersync/web'] },
  worker: { format: 'es' },
  build: { target: 'esnext' },
  preview: { host: '127.0.0.1', port: 5180, strictPort: true },
  plugins: [VitePWA({
    registerType: 'prompt',
    // the whole app, database engine included, must open with no network
    workbox: { globPatterns: ['**/*.{js,css,html,wasm,svg}'], maximumFileSizeToCacheInBytes: 10_000_000 },
    manifest: { name: 'Counter spike', short_name: 'Counter', display: 'standalone', theme_color: '#0e7a56' },
  })],
});
