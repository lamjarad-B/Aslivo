import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

/**
 * NestJS resolves dependencies from `design:paramtypes` metadata, which is
 * emitted by TypeScript's `emitDecoratorMetadata`. Vitest transforms with
 * esbuild, which cannot emit that metadata — dependency injection would
 * silently resolve to `undefined` in every test.
 *
 * SWC does emit it, so the whole test suite is transformed with SWC instead.
 */
export default defineConfig({
  test: {
    globals: false,
    environment: 'node',
    include: ['src/**/*.spec.ts', 'test/**/*.spec.ts'],
    root: './',
  },
  plugins: [
    swc.vite({
      module: { type: 'es6' },
      jsc: {
        target: 'es2023',
        parser: { syntax: 'typescript', decorators: true },
        transform: { legacyDecorator: true, decoratorMetadata: true },
      },
    }),
  ],
});
