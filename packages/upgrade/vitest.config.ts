import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    globals: false,
    include: ["test/**/*.test.ts"],
    exclude: ["node_modules/**", "dist/**", "test/fixtures/**"],
    pool: "forks",
    testTimeout: 60000,
    hookTimeout: 60000,
    env: { TZ: "UTC" },
  },
});
