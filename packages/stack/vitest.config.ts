import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    globals: false,
    include: ["test/**/*.test.{ts,tsx}"],
    exclude: ["node_modules/**", "dist/**", "test/fixtures/**"],
    setupFiles: ["test/setup/next-runtime.ts"],
    pool: "forks",
    testTimeout: 60000,
    hookTimeout: 60000,
    env: { TZ: "UTC" },
  },
});
