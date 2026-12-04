import { stackVitestConfig } from "@wwchen/stack/configs/vitest";
import { defineConfig } from "vitest/config";
import { fragments } from "./src/stack/env.ts";

export default defineConfig(
  stackVitestConfig({ test: { env: { FEED_URL: "http://localhost/feed" } } }, { fragments }),
);
