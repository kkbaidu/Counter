import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

// the owner's screens call the API on their own address, so the sign-in cookie is same-origin
const proxy = { '/api': 'http://127.0.0.1:56060', '^/owner/': 'http://127.0.0.1:56060' };

export default defineConfig({
  optimizeDeps: { exclude: ['@powersync/web'] },
  worker: { format: 'es' },
  build: { target: 'esnext', rolldownOptions: { input: { main: 'index.html', office: 'office.html' } } },
  server: { proxy },
  preview: { host: '127.0.0.1', port: 5180, strictPort: true, proxy },
  plugins: [react(), VitePWA({
    registerType: 'prompt',
    // the whole app, database engine included, must open with no network
    workbox: { globPatterns: ['**/*.{js,css,html,wasm,svg}'], maximumFileSizeToCacheInBytes: 10_000_000,
      // the till stores none of the owner's screens, and must not answer for them
      globIgnores: ['office.html', 'assets/office*', 'assets/Phosphor*'], navigateFallbackDenylist: [/^\/office/] },
    manifest: { name: 'Counter spike', short_name: 'Counter', display: 'standalone', theme_color: '#0e7a56' },
  })],
});
