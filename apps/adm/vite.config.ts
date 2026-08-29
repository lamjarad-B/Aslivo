import { fileURLToPath, URL } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

/**
 * The back office.
 *
 * The fourth bundle, and the one with the most dangerous powers: these routes
 * refund payments, unpublish operators and read customer data. A separate
 * origin from the three others is what keeps a session that can do all of that
 * out of reach of any page a guest, a traveller or an operator can open.
 */
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  server: {
    port: 5175,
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
