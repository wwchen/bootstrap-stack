import { stackVitestConfig } from "@wwchen/stack/configs/vitest";
import { authTestEnv } from "@wwchen/stack-auth/env";
import { defineConfig } from "vitest/config";

export default defineConfig(
  stackVitestConfig({
    test: {
      setupFiles: ["@wwchen/stack/db/testing/isolate", "tests/setup.ts"],
      env: { ...authTestEnv, FEED_URL: "http://localhost/feed" },
    },
  }),
);
