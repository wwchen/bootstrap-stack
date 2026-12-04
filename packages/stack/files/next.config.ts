// Owned by @wwchen/stack: `stack sync` writes this file. Put this app's own Next config in `next.config.app.ts`; `withStack` adds the security headers and the production CSP, and `tracing` (generated from the packages) names the files each route reads at run time.
import { withStack } from "@wwchen/stack/next";
import appConfig from "./next.config.app.ts";
import { tracing } from "./src/stack/next.ts";

export default withStack(appConfig, { tracing });
