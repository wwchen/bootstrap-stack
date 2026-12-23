import { type NextRequest, NextResponse } from "next/server.js";
import { SIGN_IN_PAGE } from "./config.ts";

/**
 * The redirect half of route protection, for the app's `src/proxy.ts` (Next 16's name for middleware), and the only place the request path is knowable: a Next 16 server layout receives no pathname, so `/sign-in?next=<path>` cannot be built there. Running before routing also means an anonymous request is redirected rather than answered with a 404 by a page it cannot see yet. And it is where the sign-in page gets the address the app chose, while its file stays where it is.
 *
 * This checks only for the PRESENCE of a session cookie: a proxy has no database. It is a convenience — the real enforcement is `requireSession()` in the `(app)` layout, and every API route guards itself. Its own module, `@wwchen/stack-auth/proxy`, so the proxy bundle never pulls in the database or the auth provider.
 */

// Better Auth names its cookie `<prefix>.session_token`, and prefixes it `__Secure-` when the cookie is secure — which it is whenever the app's URL is https.
const SESSION_COOKIES = ["better-auth.session_token", "__Secure-better-auth.session_token"];

/**
 * Paths the proxy never asks a session for: the ones `proxyMatcher` leaves out, so the proxy does not rely on its matcher to skip them, and the sign-in page with what is under it, which the matcher lets in.
 *
 * `/api/**` is excluded for a reason, not for tidiness: an unauthenticated API call must answer 401 with the `{ error: { code, message } }` envelope from its own route; a redirect would hand the caller a 307 to an HTML page. Sign-in must stay out too, or an anonymous visitor redirects to it forever.
 */
const EXCLUDED =
  /^\/(?:api(?:\/|$)|sign-in(?:\/|$)|_next\/|favicon\.ico$|.*\.(?:svg|png|jpg|jpeg|gif|webp|ico|txt|xml|webmanifest)$)/;

/**
 * For the app's `export const config = { matcher: [...] }`: page routes only. Next reads the matcher statically at build time, so the app's `src/proxy.ts` writes this value out literally rather than importing it; this export is what a test compares that literal against. A literal cannot follow a setting, so it holds nothing an app can set: the sign-in page and the public paths match, and the proxy lets them through itself.
 */
export const proxyMatcher = [
  "/((?!api(?:/|$)|_next/|favicon\\.ico$|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|txt|xml|webmanifest)$).*)",
];

/** What the proxy takes of the app's `authConfig`, which `src/proxy.ts` passes whole. */
export type SessionProxyOptions = {
  /** The sign-in page's address: where an anonymous request is sent, and where the page is served. Defaults to `/sign-in`, the page's own path. It opens nothing under it. */
  signInPath?: string;
  /** Paths anyone may see. Each covers itself and everything under it; `/` covers only `/`. */
  publicPaths?: readonly string[];
};

/** The request's URL at another path of the app: the query as it was written, and the app's `basePath` and the request's trailing slash. */
function at(req: NextRequest, pathname: string) {
  const url = req.nextUrl.clone();
  url.pathname = pathname;
  return url;
}

export function sessionProxy(opts: SessionProxyOptions = {}): (req: NextRequest) => NextResponse {
  const { signInPath = SIGN_IN_PAGE, publicPaths = [] } = opts;
  const isOpen = (pathname: string) =>
    EXCLUDED.test(pathname) ||
    publicPaths.some(
      (path) => pathname === path || (path !== "/" && pathname.startsWith(`${path}/`)),
    );

  return (req) => {
    const { pathname, search } = req.nextUrl;
    // Before the session is looked at: the address is the page's for everyone, and a `/sign-in` in a bookmark, a mail or the app's own code leads to it.
    if (signInPath !== SIGN_IN_PAGE) {
      const path = pathname.replace(/\/$/, "");
      if (path === signInPath) return NextResponse.rewrite(at(req, SIGN_IN_PAGE));
      if (path === SIGN_IN_PAGE) return NextResponse.redirect(at(req, signInPath));
    }

    const signedIn = SESSION_COOKIES.some((name) => req.cookies.has(name));
    if (signedIn || isOpen(pathname)) return NextResponse.next();

    const target = at(req, signInPath);
    target.search = "";
    target.searchParams.set("next", `${pathname}${search}`);
    return NextResponse.redirect(target);
  };
}
