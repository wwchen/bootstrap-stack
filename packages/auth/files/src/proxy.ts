// Owned by @wwchen/stack-auth: `stack sync` writes this file.
//
// Next's request hook. It only checks that a session cookie is present and sends anyone without one to `/sign-in?next=<path>`; the real check is `requireSession()` in the `(app)` layout. The pages anyone may see are `publicPaths` in `stack.config.ts`'s `authSettings`, which `stack sync` writes here.
import { sessionProxy } from "@wwchen/stack-auth/proxy";

export const proxy = sessionProxy();

// Next reads the matcher statically at build time, so it is written out here rather than imported; `tests/unit/proxy.test.ts` checks it equals the stack's `proxyMatcher`. Page routes only: `/api` answers its own 401s.
export const config = {
  matcher: [
    "/((?!api(?:/|$)|sign-in(?:/|$)|_next/|favicon\\.ico$|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|txt|xml|webmanifest)$).*)",
  ],
};
