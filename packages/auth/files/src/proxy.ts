// Owned by @wwchen/stack-auth: `stack sync` writes this file.
//
// Next's request hook. It only checks that a session cookie is present and sends anyone without one to the sign-in page with `?next=<path>`; the real check is `requireSession()` in the `(app)` layout. It also serves that page at its address, where `/sign-in` leads. The address is `signInPath` and the pages anyone may see are `publicPaths`, both in `stack.config.ts`'s `authSettings`, which `stack sync` writes into `src/stack/settings.ts`.
import { sessionProxy } from "@wwchen/stack-auth/proxy";
import { authConfig } from "./stack/settings.ts";

export const proxy = sessionProxy(authConfig);

// Next reads the matcher statically at build time, so it is written out here rather than imported, and holds nothing a setting changes; `tests/unit/proxy.test.ts` checks it equals the stack's `proxyMatcher`. Page routes only: `/api` answers its own 401s.
export const config = {
  matcher: [
    "/((?!api(?:/|$)|_next/|favicon\\.ico$|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|txt|xml|webmanifest)$).*)",
  ],
};
