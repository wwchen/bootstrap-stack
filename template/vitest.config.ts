import { stackVitestConfig } from "@wwchen/stack/configs/vitest";
import { defineConfig } from "vitest/config";
import { fragments } from "./src/stack/env.ts";

// The stack's preset (tests/unit and tests/integration, an isolated database, the `@/` alias) plus each package's test values from the generated fragments, and this app's own settings: `include`, `exclude`, `setupFiles` and `env` are added to the preset's.
export default defineConfig(
  stackVitestConfig({ test: { setupFiles: ["tests/setup/next-runtime.ts"] } }, { fragments }),
);
