import { stackVitestConfig } from "@wwchen/stack/configs/vitest";
import { defineConfig } from "vitest/config";

export default defineConfig(
  stackVitestConfig({
    test: {
      env: { FEED_URL: "http://localhost/feed" },
    },
  }),
);
