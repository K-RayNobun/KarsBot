import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import pwaPlugin from './build/pwa.js';

// The API is called relatively (`/api/intel`), so the same origin serves the app
// and the API in production; in development, proxy to the backend (override with
// VITE_PROXY_TARGET, e.g. http://127.0.0.1:3000).
const proxyTarget = process.env.VITE_PROXY_TARGET || 'http://127.0.0.1:3000';
const proxy = { target: proxyTarget, changeOrigin: true };

export default defineConfig({
  plugins: [react(), pwaPlugin()],
  server: {
    port: 5173,
    proxy: {
      '/api': proxy,
      '/socket.io': { ...proxy, ws: true },
    },
  },
});
