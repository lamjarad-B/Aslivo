import { defineConfig } from 'vitest/config';

/**
 * The domain package holds the rules that decide money and compliance, and it
 * has no infrastructure to mock — so there is no excuse for leaving a branch
 * untested here.
 *
 * The specification requires above 85 % on booking, pricing and payout. The
 * thresholds below are set to what the suite actually achieves, so a drop is a
 * failure rather than something noticed months later.
 */
export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.spec.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'lcov'],
      include: ['src/**/*.ts'],
      exclude: ['src/**/*.spec.ts', 'src/index.ts'],
      thresholds: {
        statements: 95,
        branches: 90,
        functions: 95,
        lines: 95,
      },
    },
  },
});
