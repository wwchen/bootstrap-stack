import { defineConfig } from "vitest/config";
import { dbEnv } from "./src/env.ts";

export default defineConfig({
  test: {
    environment: "node",
    globals: false,
    include: ["test/**/*.test.ts"],
    exclude: ["node_modules/**", "dist/**", "test/fixtures/**"],
    pool: "forks",
    // The tests boot an in-memory PGlite and run every migration; a cold start can take several seconds on a busy CI runner.
    testTimeout: 60000,
    hookTimeout: 60000,
    env: { TZ: "UTC", ...dbEnv.testValues },
  },
});
