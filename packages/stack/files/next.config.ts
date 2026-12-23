// Owned by @wwchen/stack: `stack sync` writes this file. Put this app's own Next config in `next.config.app.ts`, and the other origins its pages load from in `coreSettings({ allowedOrigins })` in `stack.config.ts`. `withStack` adds the security headers and the production CSP, and `tracing` (generated from the packages) names the files each route reads at run time.
import { withStack } from "@wwchen/stack/next";
import appConfig from "./next.config.app.ts";
import { tracing } from "./src/stack/next.ts";
import { coreConfig } from "./src/stack/settings.ts";

export default withStack(appConfig, { config: coreConfig, tracing });
