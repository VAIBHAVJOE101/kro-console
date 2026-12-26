import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// The browser only ever talks to this server. API calls are passed on to the backend, so cookies work without CORS.
const target = process.env.KRO_BACKEND || 'http://127.0.0.1:8080';
const proxy = { target, changeOrigin: false };

export default defineConfig({
  plugins: [react()],
  server: { host: '127.0.0.1', port: 5173, proxy: { '/api': { ...proxy, ws: true }, '/oauth2': proxy, '/login/oauth2': proxy } },
  build: { chunkSizeWarningLimit: 900 },
  test: { environment: 'jsdom' },
});
