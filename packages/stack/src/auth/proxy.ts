import { type NextRequest, NextResponse } from "next/server.js";

/**
 * The redirect half of route protection, for the app's `src/proxy.ts` (Next 16's name for
 * middleware), and the only place the request path is knowable: a Next 16 server layout receives no
 * pathname, so `/sign-in?next=<path>` cannot be built there. Running before routing also means an
 * anonymous request is redirected rather than answered with a 404 by a page it cannot see yet.
 *
 * This checks only for the PRESENCE of a session cookie: a proxy has no database. It is a
 * convenience — the real enforcement is `requireSession()` in the `(app)` layout, and every API
 * route guards itself. Its own module, `@wwchen/stack/auth/proxy`, so the proxy bundle never pulls
 * in the database or the auth provider.
 */

// Better Auth names its cookie `<prefix>.session_token`, and prefixes it `__Secure-` when the
// cookie is secure — which it is whenever the app's URL is https.
const SESSION_COOKIES = ["better-auth.session_token", "__Secure-better-auth.session_token"];

/**
 * Paths the proxy never redirects, matching what `proxyMatcher` leaves out — so the proxy is right
 * even when an app widens its matcher.
 *
 * `/api/**` is excluded for a reason, not for tidiness: an unauthenticated API call must answer 401
 * with the `{ error: { code, message } }` envelope from its own route; a redirect would hand the
 * caller a 307 to an HTML page. Sign-in must stay out too, or an anonymous visitor redirects to it
 * forever.
 */
const EXCLUDED =
  /^\/(?:api(?:\/|$)|sign-in(?:\/|$)|_next\/|favicon\.ico$|.*\.(?:svg|png|jpg|jpeg|gif|webp|ico|txt|xml|webmanifest)$)/;

/**
 * For the app's `export const config = { matcher: [...] }`: page routes only. Next reads the
 * matcher statically at build time, so the app's `src/proxy.ts` writes this value out literally
 * rather than importing it; this export is what a test compares that literal against.
 */
export const proxyMatcher = [
  "/((?!api(?:/|$)|sign-in(?:/|$)|_next/|favicon\\.ico$|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|txt|xml|webmanifest)$).*)",
];

export type SessionProxyOptions = {
  /** Where an anonymous request is sent. Defaults to `/sign-in`. */
  signInPath?: string;
  /** Paths anyone may see. Each covers itself and everything under it; `/` covers only `/`. */
  publicPaths?: string[];
};

export function sessionProxy(opts: SessionProxyOptions = {}): (req: NextRequest) => NextResponse {
  const signInPath = opts.signInPath ?? "/sign-in";
  const open = [signInPath, ...(opts.publicPaths ?? [])];
  const isOpen = (pathname: string) =>
    EXCLUDED.test(pathname) ||
    open.some((path) => pathname === path || (path !== "/" && pathname.startsWith(`${path}/`)));

  return (req) => {
    const { pathname, search } = req.nextUrl;
    const signedIn = SESSION_COOKIES.some((name) => req.cookies.has(name));
    if (signedIn || isOpen(pathname)) return NextResponse.next();

    const target = req.nextUrl.clone();
    target.pathname = signInPath;
    target.search = "";
    target.searchParams.set("next", `${pathname}${search}`);
    return NextResponse.redirect(target);
  };
}
