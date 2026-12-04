import { stackVitestConfig } from "@wwchen/stack/configs/vitest";
import { authTestEnv } from "@wwchen/stack-auth/env";
import { defineConfig } from "vitest/config";

// The stack's preset (tests/unit and tests/integration, an isolated database, the `@/` alias) plus this app's own settings: `include`, `exclude`, `setupFiles` and `env` are added to the preset's. `authTestEnv` is auth's test-only secret.
export default defineConfig(
  stackVitestConfig({
    test: {
      setupFiles: ["tests/setup/next-runtime.ts"],
      env: authTestEnv,
    },
  }),
);
