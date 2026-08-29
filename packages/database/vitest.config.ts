import { defineConfig } from 'vitest/config';

/**
 * Integration tests, run one file at a time.
 *
 * Every file here talks to the *same* PostgreSQL, and several deliberately open
 * large connection pools in order to create real contention — the seat lock
 * proof fires two hundred concurrent requests, and the shared-resource proof
 * twenty. Run in parallel, the files stop competing for rows and start
 * competing for connections instead: the server refuses them, and the failure
 * surfaces as `CONNECT_TIMEOUT` in whichever test happened to be unlucky.
 *
 * That is not the concurrency any of them is testing, and it makes the suite
 * flaky in the worst way — green when run one by one, red together, with an
 * error that points at the database rather than at the cause.
 *
 * Sequential files, concurrent requests *within* a file. The contention that
 * matters is preserved exactly; only the accidental kind is removed.
 */
export default defineConfig({
  test: {
    fileParallelism: false,
    // Long enough for two hundred concurrent holds against a real server,
    // short enough that a genuine deadlock fails rather than hangs.
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
