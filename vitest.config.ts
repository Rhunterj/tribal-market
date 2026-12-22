import { defineConfig } from "vitest/config";

// The database-backed suites (core read/write, collector run) start a fresh in-memory Postgres (PGlite) per test,
// about 1 s each and several seconds under load; the 5 s default made them flaky. 30 s is still a hang detector.
export default defineConfig({
  test: {
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
