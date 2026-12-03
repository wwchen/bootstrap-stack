import { headers as requestHeaders } from "next/headers.js";
import { clientIp } from "./http/client-ip.ts";
import { memoryRateLimitStore, rateLimitedResponse } from "./limits.ts";
import { safeNext } from "./safe-next.ts";
import type { AuthProvider, AuthResult, Session } from "./types.ts";

/**
 * The app's one auth object: `export const auth = createAuth({ provider })` in `src/lib/auth.ts`, and every session read, sign-in and sign-out goes through it. Which provider runs sign-in is invisible past this point.
 *
 * The sign-in functions are plain async functions that read the request through `next/headers`; the app's thin `actions.ts` marks them `"use server"` (the package ships no server-action module). They must run as server actions: that is where Next lets a cookie be set, and the provider sets its cookies there — Better Auth's `nextCookies()` writes each `Set-Cookie` of an in-process call (Google's signed state cookie, sign-out's cleared session) into `cookies()`.
 */

export type CreateAuthOptions = {
  provider: AuthProvider;
  /**
   * Sign-in requests allowed per client address per hour (default 10). Spent by every magic-link request and Google start, whatever the address typed. `Infinity` turns the limit off.
   */
  rateLimitPerHour?: number;
  /** Proxies in front of the app that append to `X-Forwarded-For` (default 0, as on Vercel). */
  trustedProxyHops?: number;
};

export type StackAuth = {
  /** The session, or null. Reads `headers` when given (route handlers), else the request's. */
  getSession(headers?: Headers): Promise<Session | null>;
  /**
   * The session, or a redirect to `/sign-in?next=<nextPath>`. A server layout cannot see the request path in Next 16, so the caller supplies it; the proxy redirects with the real one.
   */
  requireSession(nextPath?: string): Promise<Session>;
  /**
   * An admin's session, or the not-found page: a signed-in user who is not an admin gets the same 404 a missing page does, so admin pages do not announce themselves. Pages only — `notFound()` throws, so API routes check `session.user.role` and answer the envelope instead.
   */
  requireAdmin(): Promise<Session>;
  /**
   * Sends a sign-in link. `{ ok: true }` for every address, known or not (the provider sends nothing to an address nobody added). `rate_limited` once this caller's budget is spent.
   */
  requestMagicLink(input: { email: string; next?: string }): Promise<AuthResult>;
  /** Starts Google sign-in; `redirect` is Google's URL, for the action to `redirect()` to. */
  startGoogleSignIn(next?: string): Promise<AuthResult>;
  /** Ends the session and clears its cookie. A failure is logged and swallowed. */
  signOut(): Promise<void>;
  /** For `app/api/auth/[...all]/route.ts`: `export const GET = auth.handler, POST = auth.handler`. */
  handler(req: Request): Promise<Response>;
  /** Invite-only user management. */
  users: AuthProvider["users"];
};

const SIGN_IN_PATH = "/sign-in";

/**
 * `redirect` and `notFound`, imported on call by their bare name. Next's bundler gives server code its own versions only for the bare `next/navigation`; `next/navigation.js` is the client module, which cannot load in a route handler. Plain Node (the `stack` CLI importing the app's auth) cannot resolve the bare name, and never calls this.
 */
const navigation = () => import("next/navigation");

/** The window of every sign-in budget. */
const HOUR_MS = 60 * 60 * 1000;

/**
 * The bucket the sign-in functions spend, under the path of the route that does the same thing, so a raw POST to that route and the server action share one budget: neither is a way around the other.
 */
const SIGN_IN_BUDGET_PATH = "/api/auth/sign-in/magic-link";

/**
 * Better Auth's password routes. Passwords are off unless an app opts in with `betterAuthProvider({ emailAndPassword })`; it then calls `provider.instance.api.signInEmail / changePassword / verifyPassword` in-process from its own server action, with a budget of its own. Served here too, each would be a second door with its own budget, multiplying the guesses an attacker gets. Answered 404 whether or not the option is on (off, Better Auth refuses them anyway).
 */
const NOT_SERVED: ReadonlySet<string> = new Set([
  "/api/auth/sign-in/email",
  "/api/auth/change-password",
  "/api/auth/verify-password",
]);

type Refusal = { code: "rate_limited"; retryAfterSeconds: number } | { code: "unavailable" };

export function createAuth(opts: CreateAuthOptions): StackAuth {
  const { provider } = opts;
  const limit = opts.rateLimitPerHour ?? 10;
  const trustedProxyHops = opts.trustedProxyHops ?? 0;
  const limiter = provider.limiter ?? memoryRateLimitStore();

  /**
   * One request against `path`'s budget for this caller: null when it fits, else the refusal. A store that fails refuses the request as `unavailable`: a budget nobody can count is never waved through.
   */
  async function spendBudget(path: string, headers: Headers): Promise<Refusal | null> {
    if (!Number.isFinite(limit)) return null;
    const caller = clientIp(headers, trustedProxyHops) ?? "unknown";
    try {
      const { allowed, retryAfterSeconds } = await limiter.hit(`${caller}:${path}`, limit, HOUR_MS);
      return allowed ? null : { code: "rate_limited", retryAfterSeconds };
    } catch (error) {
      // The bucket names the caller's address, so it stays out of the log.
      console.error("[auth] rate_limit store failed: sign-in refused until it answers", {
        message: errorMessage(error),
      });
      return { code: "unavailable" };
    }
  }

  /** Spends one sign-in request from this caller's budget: the refusal's code, or null when it fits. */
  async function budgetSpent(): Promise<Refusal["code"] | null> {
    const headers = await requestHeaders();
    return (await spendBudget(SIGN_IN_BUDGET_PATH, headers))?.code ?? null;
  }

  async function getSession(headers?: Headers): Promise<Session | null> {
    return provider.getSession(headers ?? (await requestHeaders()));
  }

  async function requireSession(nextPath = "/"): Promise<Session> {
    const current = await getSession();
    if (!current) {
      const { redirect } = await navigation();
      return redirect(`${SIGN_IN_PATH}?next=${encodeURIComponent(safeNext(nextPath))}`);
    }
    return current;
  }

  return {
    getSession,
    requireSession,

    async requireAdmin() {
      const current = await requireSession();
      if (current.user.role !== "admin") return (await navigation()).notFound();
      return current;
    },

    // The provider passes `next` through as given, so it is made safe here, before any provider sees it. The budget is spent by every request, known address or not, so it says nothing.
    async requestMagicLink(input) {
      const next = safeNext(input.next);
      const refused = await budgetSpent();
      if (refused) return { ok: false, code: refused };
      return provider.signIn.magicLink(input.email, next);
    },

    async startGoogleSignIn(next) {
      const target = safeNext(next);
      const refused = await budgetSpent();
      if (refused) return { ok: false, code: refused };
      return provider.signIn.oauth("google", target);
    },

    async signOut() {
      const headers = await requestHeaders();
      try {
        await provider.signOut(headers);
      } catch (error) {
        // The caller is sent to sign-in either way, and a session that survived still expires.
        const message = error instanceof Error ? error.message : String(error);
        console.error("[auth] sign-out failed", { message });
      }
    },

    async handler(req) {
      const path = routePath(req);
      if (NOT_SERVED.has(path) || [...NOT_SERVED].some((route) => path.startsWith(`${route}/`))) {
        return Response.json(
          { error: { code: "not_found", message: "Not found." } },
          { status: 404 },
        );
      }
      // Every route, per path: asking for links is limited apart from following them.
      const refused = await spendBudget(path, req.headers);
      if (!refused) return provider.handler(req);
      return refused.code === "rate_limited"
        ? rateLimitedResponse(refused.retryAfterSeconds)
        : Response.json(
            { error: { code: "unavailable", message: "Sign-in is unavailable. Try again later." } },
            { status: 503 },
          );
    },

    users: provider.users,
  };
}

/** An error's message and its cause's: a failed query's driver error (`relation "rate_limit" does not exist`) is the cause. */
function errorMessage(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  return error.cause instanceof Error ? `${error.message}: ${error.cause.message}` : error.message;
}

/**
 * The request's path in one canonical spelling: percent-decoded, lower-cased, without repeated or trailing slashes. Better Auth routes none of the other spellings, so this is a backstop: if a router ever does, `/api/auth/sign-in/%65mail/` is still a path that is not served, and a spelling of the sign-in path is not a fresh budget.
 */
function routePath(req: Request): string {
  const raw = new URL(req.url).pathname;
  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    // Malformed escapes: compare the raw path.
  }
  return decoded
    .toLowerCase()
    .replace(/\/{2,}/g, "/")
    .replace(/(.)\/$/, "$1");
}

export { clientIp } from "./http/client-ip.ts";
export { type RateLimitInput, rateLimit } from "./http/rate-limit.ts";
export { memoryRateLimitStore, type RateLimitStore, rateLimitedResponse } from "./limits.ts";
export { safeNext } from "./safe-next.ts";
export type {
  AppUser,
  AuthErrorCode,
  AuthProvider,
  AuthResult,
  Role,
  Session,
} from "./types.ts";
