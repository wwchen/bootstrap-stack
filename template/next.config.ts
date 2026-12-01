// Owned by @wwchen/stack: `copier update` rewrites this file. Put this app's own Next config in
// `next.config.app.ts`; `withStack` adds the security headers, the production CSP and the
// migrations folder the health route reads.
import { withStack } from "@wwchen/stack/next";
import appConfig from "./next.config.app.ts";

export default withStack(appConfig);
