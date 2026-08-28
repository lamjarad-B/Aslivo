import { fileURLToPath, URL } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

/**
 * The operator space.
 *
 * A separate bundle from the traveller site, not a route inside it. Three
 * reasons, in order of weight: an operator's session must never be reachable
 * from a page a stranger can visit; the two have almost no shared code; and the
 * traveller site is server-rendered for search engines, which this must never
 * be — it is a private tool.
 */
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  server: {
    port: 5173,
    // Same-origin in development, so cookies and CORS behave as they will in
    // production behind one domain.
    proxy: {
      '/api': {
        target: process.env['VITE_API_PROXY'] ?? 'http://localhost:3101',
        changeOrigin: true,
      },
    },
  },
  build: {
    // The operator space is used on mid-range Android phones on 3G at a meeting
    // point. A source map served alongside would double what has to arrive.
    sourcemap: false,
    target: 'es2022',
  },
});
