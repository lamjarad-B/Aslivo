import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vite';

/**
 * The embeddable widget (EF-239).
 *
 * Built as a single IIFE, not an application bundle: this file is downloaded
 * by someone else's page from a plain `<script src>` tag, so there is no
 * import map, no code splitting and no dependency on anything already loaded
 * there — the whole point is that it works on a page this platform does not
 * control and did not build.
 */
export default defineConfig({
  build: {
    lib: {
      entry: fileURLToPath(new URL('./src/widget.ts', import.meta.url)),
      name: 'AslivoWidget',
      formats: ['iife'],
      fileName: () => 'widget.js',
    },
    cssCodeSplit: false,
    sourcemap: false,
    target: 'es2020',
  },
});
