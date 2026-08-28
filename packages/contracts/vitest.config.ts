import { defineConfig } from 'vitest/config';

/**
 * The contracts are the only definition of what may cross the wire, and they
 * run on both sides of it — the API validates with them, the clients infer
 * their types from them. A rule that is wrong here is wrong everywhere at once,
 * so the schemas that normalise operator input are tested directly.
 */
export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.spec.ts'],
  },
});
