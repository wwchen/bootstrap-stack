import type { Gate } from "@wwchen/stack";
import { safeNext } from "@wwchen/stack/http";
import { waitForLink } from "@wwchen/stack-notify";
import { headers as requestHeaders } from "next/headers.js";
import { sessionGate } from "./gate.ts";
import { PASSWORD_ROUTES } from "./password-routes.ts";
import type { AuthProvider, AuthResult, PasswordSetResult, Session } from "./types.ts";

/**
 * The app's one auth object: `export const auth = createAuth({ provider })` in `src/lib/auth.ts`, and every session read, sign-in and sign-out goes through it. Which provider runs sign-in is invisible past this point.
 *
 * The sign-in functions are plain async functions that read the request through `next/headers`; the app's thin `actions.ts` marks them `"use server"` (the package ships no server-action module). They must run as server actions: that is where Next lets a cookie be set, and the provider sets its cookies there — Better Auth's `nextCookies()` writes each `Set-Cookie` of an in-process call (Google's signed state cookie, sign-out's cleared session) into `cookies()`.
 */

export type CreateAuthOptions = {
  provider: AuthProvider;
  /** How long after a sign-in, by any method, `password.set` needs no current password (default 900). */
  passwordResetWindowSeconds?: number;
};

export type StackAuth = {
  /** The session, or null. Reads `headers` when given (route handlers), else the request's. */
  getSession(headers?: Headers): Promise<Session | null>;
  /**
   * The session, or a redirect to `/sign-in?next=<nextPath>`. A server layout cannot see the request path in Next 16, so the caller supplies it; the proxy redirects with the real one.
   */
  requireSession(nextPath?: string): Promise<Session>;
  /**
   * An admin's session, or the not-found page: a signed-in user who is not an admin gets the same 404 a missing page does, so admin pages do not announce themselves. Pages only — `notFound()` throws, so API routes take `gate({ admin: true })` instead.
   */
  requireAdmin(): Promise<Session>;
  /**
   * The gate for `apiHandler({ gate: auth.gate(), label }, fn)`: no session is a 401; with `admin`, a user who is not an admin is a 404; otherwise the session is the handler's principal. Reads the session from the headers it is handed.
   */
  gate(opts?: { admin?: boolean }): Gate<Session>;
  /**
   * Sends a sign-in link. `{ ok: true }` for every address, known or not (the provider sends nothing to an address nobody added).
   */
  requestMagicLink(input: { email: string; next?: string }): Promise<AuthResult>;
  /** Starts Google sign-in; `redirect` is Google's URL, for the action to `redirect()` to. */
  startGoogleSignIn(next?: string): Promise<AuthResult>;
  /**
   * Signs in with a password and sets the session cookie. `refused` alike for a wrong password, an unknown email or a user with no password; `unavailable` when the provider keeps no passwords.
   */
  signInWithPassword(input: { email: string; password: string }): Promise<AuthResult>;
  /** The session user's password. */
  password: {
    /** Whether the session's user has a password; false with no session, or no passwords. */
    has(): Promise<boolean>;
    /**
     * Sets the session user's password: `set` when they have none; with `currentPassword`, `changed` or `wrong_password`; without, `reset` inside the reset window after a sign-in, else `current_password_required`. A change or reset signs out every other session of the user.
     */
    set(input: { currentPassword?: string; newPassword: string }): Promise<PasswordSetResult>;
  };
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

/**
 * Better Auth's password routes. Passwords are off unless an app opts in with `betterAuthProvider({ emailAndPassword })`; they are then reached in-process through `signInWithPassword` and `password` only. Served here too, each would be a second door around them. Answered 404 whether or not the option is on (off, Better Auth refuses them anyway).
 */
const NOT_SERVED: ReadonlySet<string> = new Set(
  PASSWORD_ROUTES.map((route) => `/api/auth${route.replace(/\/:.*$/, "")}`),
);

export function createAuth(opts: CreateAuthOptions): StackAuth {
  const { provider } = opts;
  const resetWindowMs = (opts.passwordResetWindowSeconds ?? 15 * 60) * 1000;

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

    gate(opts) {
      return sessionGate(getSession, opts);
    },

    // The provider passes `next` through as given, so it is made safe here, before any provider sees it.
    async requestMagicLink(input) {
      return provider.signIn.magicLink(input.email, safeNext(input.next));
    },

    async startGoogleSignIn(next) {
      return provider.signIn.oauth("google", safeNext(next));
    },

    async signInWithPassword({ email, password }) {
      if (!provider.password) return { ok: false, code: "unavailable" };
      const headers = await requestHeaders();
      try {
        const outcome = await provider.password.signIn(email, password, headers);
        return outcome === "signed_in" ? { ok: true } : { ok: false, code: "refused" };
      } catch (error) {
        // Never the address: the log would otherwise say which emails were tried.
        console.error("[auth] password sign-in failed", { message: errorMessage(error) });
        return { ok: false, code: "unavailable" };
      }
    },

    password: {
      async has() {
        if (!provider.password) return false;
        const current = await getSession();
        return current ? provider.password.has(current.user.id) : false;
      },

      async set({ currentPassword, newPassword }) {
        if (!provider.password) return { ok: false, code: "unavailable" };
        const headers = await requestHeaders();
        try {
          return await provider.password.set({
            headers,
            ...(currentPassword !== undefined ? { currentPassword } : {}),
            newPassword,
            resetWindowMs,
          });
        } catch (error) {
          console.error("[auth] password change failed", { message: errorMessage(error) });
          return { ok: false, code: "unavailable" };
        }
      },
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
      return provider.handler(req);
    },

    users: provider.users,
  };
}

/** An error's message and its cause's: a failed query's driver error is the cause. */
function errorMessage(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  return error.cause instanceof Error ? `${error.message}: ${error.cause.message}` : error.message;
}

/**
 * The request's path in one canonical spelling: percent-decoded, lower-cased, without repeated or trailing slashes. Better Auth routes none of the other spellings, so this is a backstop: if a router ever does, `/api/auth/sign-in/%65mail/` is still a path that is not served.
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

export type {
  AppUser,
  AuthErrorCode,
  AuthProvider,
  AuthResult,
  PasswordSetResult,
  Role,
  Session,
} from "./types.ts";

/** The sign-in link the mail sink received after line `afterLine` (a count from `countSinkLines`), polling until `timeoutMs`. */
export const waitForMagicLink: typeof waitForLink = waitForLink;
export {
  type AssumeConfig,
  type AssumeSettings,
  DEFAULT_ASSUME,
  type Environment,
  environmentOf,
  type ImpersonateMode,
  resolveAssume,
} from "./assume/config.ts";
export { type WithoutMail, withoutMailFor } from "./assume/without-mail.ts";
export { PASSWORD_ROUTES } from "./password-routes.ts";
