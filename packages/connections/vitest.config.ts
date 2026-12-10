import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    globals: false,
    include: ["test/**/*.test.ts"],
    exclude: ["node_modules/**", "dist/**", "test/fixtures/**"],
    pool: "forks",
    // The tests boot an in-memory PGlite and run the fixture's migrations; a cold start can take several seconds on a busy CI runner.
    testTimeout: 60000,
    hookTimeout: 60000,
    env: { TZ: "UTC" },
  },
});
