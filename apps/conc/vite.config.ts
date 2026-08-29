import { fileURLToPath, URL } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

/**
 * The concierge desk.
 *
 * A separate bundle from the operator space and from the traveller site, for
 * the same reason those are separate from each other: a receptionist's session
 * must never be reachable from a page a guest can open, and the three have
 * almost no shared code.
 *
 * It is also the one built for a specific machine — a desk terminal or a tablet
 * behind a counter — which is why the whole interface fits on one screen.
 */
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  server: {
    port: 5174,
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
