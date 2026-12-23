import { createHash, timingSafeEqual } from "node:crypto";
import type { Gate } from "@wwchen/stack";
import type { EnvSource } from "@wwchen/stack/env";
import { clientIp, safeNext } from "@wwchen/stack/http";
import { waitForLink } from "@wwchen/stack-notify";
import { headers as requestHeaders } from "next/headers.js";
import { environmentOf, type ImpersonateMode } from "./assume/config.ts";
import { type WithoutMail, withoutMailFor } from "./assume/without-mail.ts";
import type { AuthConfig } from "./config.ts";
import { sessionGate } from "./gate.ts";
import { PASSWORD_ROUTES } from "./password-routes.ts";
import { processEnv } from "./process-env.ts";
import type {
  Acting,
  AssumeEventInput,
  AuthProvider,
  AuthResult,
  PasswordSetResult,
  ProviderSession,
  Session,
} from "./types.ts";

/**
 * The app's one auth object: `export const auth = createAuth({ provider, config: authConfig })` in `src/lib/auth.ts`, and every session read, sign-in and sign-out goes through it. Which provider runs sign-in is invisible past this point.
 *
 * The sign-in functions are plain async functions that read the request through `next/headers`; the app's thin `actions.ts` marks them `"use server"` (the package ships no server-action module). They must run as server actions: that is where Next lets a cookie be set, and the provider sets its cookies there — Better Auth's `nextCookies()` writes each `Set-Cookie` of an in-process call (Google's signed state cookie, sign-out's cleared session) into `cookies()`.
 */

export type CreateAuthOptions = {
  provider: AuthProvider;
  /** Sign-in's settings, resolved: `authConfig`, which `stack sync` writes to `src/stack/settings.ts`. They say where the sign-in page is, and who may view as a user, impersonate, and sign in without mail, per environment. Required, so an app whose auth object does not pass the settings `stack.config.ts` holds fails typecheck instead of running the defaults. */
  config: AuthConfig;
  /** Where the environment, the database and `PREVIEW_SIGN_IN_SECRET` are read from (default `process.env`), at each call. */
  env?: EnvSource;
  /** How long after a sign-in, by any method, `password.set` needs no current password (default 900). */
  passwordResetWindowSeconds?: number;
};

/** What starting to act answered. `not_allowed`: the real user is not an admin, or this environment's settings turn the mode off. `unknown_user`: no user has the email. `self`: the email is the admin's own. */
export type AssumeResult =
  | { ok: true }
  | { ok: false; code: "not_allowed" | "unknown_user" | "self" };

/**
 * What `getSession` and `requireSession` throw in a request that may write while the session impersonates in `see`: a server action (Next's `next-action` header, or a form post, which Next runs as an action with no header when it is posted before the page's JavaScript loads) or any request with a body (a non-empty `content-type`, a `content-length` other than 0, or a `transfer-encoding`), such as a route handler's JSON post, or, when `getSession` is given the `Request`, any method but GET and HEAD. The write stops before it is made in the other person's name. Given only headers, which carry no method, a body-less `DELETE` to a route handler is not caught. Its `name` is `"ReadOnlySessionError"`, which `apiHandler` answers 403 `read_only`. Sign-in's own actions (`assume.*`, `signOut`) read the real session and never throw it.
 */
export class ReadOnlySessionError extends Error {
  constructor() {
    super("This session may only read.");
    this.name = "ReadOnlySessionError";
  }
}

export type StackAuth = {
  /** The sign-in page's address, `signInPath` in `stack.config.ts`'s `authSettings`, for a link or a redirect of the app's own. */
  signInPath: string;
  /**
   * The effective session, or null: while acting, `user` is the impersonated user, or the admin with role `user`, and `acting` says who is behind it. Reads the `Request` or the headers when given (route handlers: pass the `Request`), else the request's. Throws `ReadOnlySessionError` while impersonating in `see` in a server action, a request with a body, or a given `Request` whose method is not GET or HEAD.
   */
  getSession(from?: Request | Headers): Promise<Session | null>;
  /**
   * The session, or a redirect to the sign-in page's address with `?next=<nextPath>`. A server layout cannot see the request path in Next 16, so the caller supplies it; the proxy redirects with the real one. Throws `ReadOnlySessionError` as `getSession` does.
   */
  requireSession(nextPath?: string): Promise<Session>;
  /**
   * An admin's session, or the not-found page: a signed-in user who is not an admin gets the same 404 a missing page does, so admin pages do not announce themselves. Pages only — `notFound()` throws, so API routes take `gate({ admin: true })` instead.
   */
  requireAdmin(): Promise<Session>;
  /**
   * The gate for `apiHandler({ gate: auth.gate(), label }, fn)`: no session is a 401; with `admin`, a user who is not an admin is a 404; a session impersonating in `see` is a 403 for any method but GET and HEAD; otherwise the effective session is the handler's principal. Reads the session from the headers it is handed.
   */
  gate(opts?: { admin?: boolean }): Gate<Session>;
  /**
   * Sends a sign-in link. `{ ok: true }` for every address, known or not. With sign-up closed the provider sends nothing to an address nobody added; with sign-up open it sends a link to such an address too, counted and capped per address and per day, and the link creates the account when it is opened.
   */
  requestMagicLink(input: { email: string; next?: string }): Promise<AuthResult>;
  /** Starts Google sign-in; `redirect` is Google's URL, for the action to `redirect()` to. */
  startGoogleSignIn(next?: string): Promise<AuthResult>;
  /**
   * Signs in with a password and sets the session cookie. `refused` alike for a wrong password, an unknown email or a user with no password; `unavailable` when the provider keeps no passwords.
   */
  signInWithPassword(input: { email: string; password: string }): Promise<AuthResult>;
  /**
   * Viewing the app as a user and impersonating, for an admin, from sign-in's own server actions; nothing over HTTP reaches them. Each reads the real session, never throwing `ReadOnlySessionError`, and judges the real user's stored role.
   */
  assume: {
    /** What the request's real user may start here, and how they act now: all off for anyone who is not an admin. */
    options(): Promise<{
      impersonate: false | ImpersonateMode;
      viewAsUser: boolean;
      acting: Acting | null;
    }>;
    /** Starts impersonating the user with `email`, in this environment's mode, ending any acting before it, and records it. */
    impersonate(email: string): Promise<AssumeResult>;
    /** Starts viewing the app as a user, ending any acting before it, and records it. */
    viewAsUser(): Promise<AssumeResult>;
    /** Goes back to the real user and ends the records; works for any signed-in user, whatever the settings. */
    stop(): Promise<void>;
  };
  /** How signing in without mail is available here: `false`, `"open"`, or `"secret"` (only with `PREVIEW_SIGN_IN_SECRET`). */
  withoutMail(): WithoutMail;
  /**
   * Signs in as an existing user without mail, where `withoutMail()` allows it: `redirect` is the sign-in link, landing on a safe `next`. `unavailable` where it is not allowed; `refused` for a missing or wrong secret where one is needed, or an email no user has. Each sign-in is recorded with `clientAddress`.
   */
  signInWithoutMail(input: {
    email: string;
    next?: string;
    secret?: string;
    clientAddress?: string | null;
  }): Promise<AuthResult>;
  /** The session user's password; while acting, the actor's own account is out of reach (`has` is false, `set` is `unavailable`). */
  password: {
    /** Whether the session's user has a password; false with no session, no passwords, or while acting. */
    has(): Promise<boolean>;
    /**
     * Sets the session user's password: `set` when they have none; with `currentPassword`, `changed` or `wrong_password`; without, `reset` inside the reset window after a sign-in, else `current_password_required`. A change or reset signs out every other session of the user.
     */
    set(input: { currentPassword?: string; newPassword: string }): Promise<PasswordSetResult>;
  };
  /** Ends the session's records of acting, then the session, and clears its cookie. A failure is logged and swallowed. */
  signOut(): Promise<void>;
  /** For `app/api/auth/[...all]/route.ts`: `export const GET = auth.handler, POST = auth.handler`. While the session is acting, only reading the session and signing out are served. A body over 16 KiB is refused with 413. */
  handler(req: Request): Promise<Response>;
  /** Whether anyone may get an account, for the sign-in page to word itself from. */
  signUp: {
    /** Whether the provider's sign-up is open: an address with no account is mailed a link that creates one. */
    open: boolean;
    /** Whether the day's cap on sign-in mails is reached, so an address with no account gets no link until the next UTC day; false with sign-up closed. A failed read is logged and answers false, so the sign-in page still renders. */
    paused(): Promise<boolean>;
  };
  /** User management: adding, listing, changing roles and removing users. */
  users: AuthProvider["users"];
};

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

/**
 * The Better Auth routes served while a session is acting. The rest act on Better Auth's session, which is the real admin's: an "update my name" while impersonating would change the admin, not the person on screen.
 */
const SERVED_WHILE_ACTING: ReadonlySet<string> = new Set([
  "/api/auth/get-session",
  "/api/auth/sign-out",
]);

const notFoundResponse = () =>
  Response.json({ error: { code: "not_found", message: "Not found." } }, { status: 404 });

/** The largest request body the handler passes to the provider. The provider stores parts of a body (a sign-in link's address and name, where an OAuth flow lands) before it knows who is asking, so the cap bounds what one request can store. */
const MAX_BODY_BYTES = 16 * 1024;

const bodyTooLargeResponse = () =>
  Response.json(
    { error: { code: "body_too_large", message: "The request body is too large." } },
    { status: 413 },
  );

const NOT_ALLOWED = { ok: false, code: "not_allowed" } as const;

/** The methods a see-only session may use when `getSession` is given the `Request`. */
const READS: ReadonlySet<string> = new Set(["GET", "HEAD"]);

/**
 * Whether the request may write: it carries Next's `next-action` header (a server action) or a body (a non-empty `content-type`, a `content-length` other than 0, or a `transfer-encoding`). A form post is a server action with no `next-action` header when it is posted before the page's JavaScript loads; a JSON post is a route handler's write. A page render, an RSC fetch and a GET carry none of these. Headers carry no method: a body-less `DELETE` is caught only by `READS`, when `getSession` is given the `Request`.
 */
function mayWrite(headers: Headers): boolean {
  if (headers.has("next-action") || headers.has("transfer-encoding")) return true;
  if ((headers.get("content-type") ?? "").trim() !== "") return true;
  const length = (headers.get("content-length") ?? "").trim();
  return length !== "" && Number(length) !== 0;
}

export function createAuth(opts: CreateAuthOptions): StackAuth {
  const { provider, config } = opts;
  // Typecheck refuses a call without it, and the `stack` CLI loads the app's auth object without a typecheck.
  if (!config) {
    throw new Error(
      "createAuth needs its config: pass `config: authConfig`, imported from src/stack/settings.ts, which `stack sync` writes",
    );
  }
  const { assume } = config;
  const env = opts.env ?? processEnv();
  const resetWindowMs = (opts.passwordResetWindowSeconds ?? 15 * 60) * 1000;

  /** The sign-in page's address for someone going to `next`, a safe path: where a request with no session is sent, and where a refused link or sign-in lands. */
  const signInFor = (next: string) => `${config.signInPath}?next=${encodeURIComponent(next)}`;

  /**
   * The session the provider stored, made effective. Acting counts only while the real user is still an admin, this environment's settings still allow the stored mode, and an impersonated user still exists; otherwise the session is the real user's own, and the stored state is left as it is.
   */
  async function effectiveOf(raw: ProviderSession): Promise<Session> {
    const own: Session = { user: raw.user, createdAt: raw.createdAt, expiresAt: raw.expiresAt };
    const realUser = raw.user;
    if (realUser.role !== "admin") return own;
    const environment = environmentOf(env);
    if (raw.impersonatingUserId !== null) {
      const mode = assume.impersonate[environment];
      if (mode === false) return own;
      const impersonating = await provider.assume.userById(raw.impersonatingUserId);
      if (!impersonating) return own;
      return { ...own, user: impersonating, acting: { mode, realUser, impersonating } };
    }
    if (raw.viewAsUser && assume.viewAsUser[environment]) {
      return {
        ...own,
        user: { ...realUser, role: "user" },
        acting: { mode: "view_as_user", realUser },
      };
    }
    return own;
  }

  /** The stored session and the effective one, or null. Never throws `ReadOnlySessionError`: sign-in's own paths read through here. */
  async function resolve(
    headers: Headers,
  ): Promise<{ raw: ProviderSession; session: Session } | null> {
    const raw = await provider.getSession(headers);
    return raw ? { raw, session: await effectiveOf(raw) } : null;
  }

  async function getSession(from?: Request | Headers): Promise<Session | null> {
    const given = from instanceof Request ? from.headers : (from ?? (await requestHeaders()));
    const session = (await resolve(given))?.session ?? null;
    const writes = mayWrite(given) || (from instanceof Request && !READS.has(from.method));
    if (session?.acting?.mode === "see" && writes) {
      throw new ReadOnlySessionError();
    }
    return session;
  }

  /**
   * Ends any acting and its records, records the start, then sets the new acting state. The record is written before the state, so a failed write leaves the session not acting rather than acting with no record.
   */
  async function start(
    raw: ProviderSession,
    headers: Headers,
    state: { impersonatingUserId: string | null; viewAsUser: boolean },
    event: Pick<AssumeEventInput, "target" | "kind" | "mode">,
  ): Promise<void> {
    if (raw.impersonatingUserId !== null || raw.viewAsUser) {
      await provider.assume.setState(raw.id, { impersonatingUserId: null, viewAsUser: false });
    }
    await provider.assume.endRecords(raw.id);
    await provider.assume.record({
      sessionId: raw.id,
      actor: raw.user,
      ...event,
      environment: environmentOf(env),
      clientAddress: clientIp(headers, proxyHops(env)),
    });
    await provider.assume.setState(raw.id, state);
  }

  async function requireSession(nextPath = "/"): Promise<Session> {
    const current = await getSession();
    if (!current) {
      const { redirect } = await navigation();
      return redirect(signInFor(safeNext(nextPath)));
    }
    return current;
  }

  return {
    signInPath: config.signInPath,
    getSession,
    requireSession,

    async requireAdmin() {
      const current = await requireSession();
      if (current.user.role !== "admin") return (await navigation()).notFound();
      return current;
    },

    gate(opts) {
      return sessionGate(async (headers) => (await resolve(headers))?.session ?? null, opts);
    },

    assume: {
      async options() {
        const current = await resolve(await requestHeaders());
        if (current?.raw.user.role !== "admin") {
          return { impersonate: false, viewAsUser: false, acting: null };
        }
        const environment = environmentOf(env);
        return {
          impersonate: assume.impersonate[environment],
          viewAsUser: assume.viewAsUser[environment],
          acting: current.session.acting ?? null,
        };
      },

      async impersonate(email) {
        const headers = await requestHeaders();
        const raw = await provider.getSession(headers);
        const mode = assume.impersonate[environmentOf(env)];
        if (raw?.user.role !== "admin" || mode === false) return NOT_ALLOWED;
        const target = await provider.assume.userByEmail(email);
        if (!target) return { ok: false, code: "unknown_user" };
        if (target.id === raw.user.id) return { ok: false, code: "self" };
        await start(
          raw,
          headers,
          { impersonatingUserId: target.id, viewAsUser: false },
          { target, kind: "impersonate", mode },
        );
        return { ok: true };
      },

      async viewAsUser() {
        const headers = await requestHeaders();
        const raw = await provider.getSession(headers);
        if (raw?.user.role !== "admin" || !assume.viewAsUser[environmentOf(env)]) {
          return NOT_ALLOWED;
        }
        await start(
          raw,
          headers,
          { impersonatingUserId: null, viewAsUser: true },
          { target: null, kind: "view_as_user", mode: "view_as_user" },
        );
        return { ok: true };
      },

      async stop() {
        const raw = await provider.getSession(await requestHeaders());
        if (!raw) return;
        // Acting stops first, as in `start`: a failure after it leaves at worst an open record, never a session still acting.
        await provider.assume.setState(raw.id, { impersonatingUserId: null, viewAsUser: false });
        await provider.assume.endRecords(raw.id);
      },
    },

    withoutMail() {
      return withoutMailFor(assume, env);
    },

    async signInWithoutMail(input) {
      const mode = withoutMailFor(assume, env);
      if (mode === false) return { ok: false, code: "unavailable" };
      if (mode === "secret" && !secretMatches(input.secret, env.PREVIEW_SIGN_IN_SECRET)) {
        return { ok: false, code: "refused" };
      }
      const target = await provider.assume.userByEmail(input.email);
      if (!target) return { ok: false, code: "refused" };
      // Reached only here, after the checks above: the provider hands the link out unguarded.
      const next = safeNext(input.next);
      const link = await provider.signIn.linkWithoutMail(input.email, next, signInFor(next));
      if (!link) return { ok: false, code: "refused" };
      await provider.assume.record({
        sessionId: null,
        actor: null,
        target,
        kind: "sign_in_without_mail",
        mode: null,
        environment: environmentOf(env),
        clientAddress: input.clientAddress ?? null,
      });
      return { ok: true, redirect: link };
    },

    // The provider passes `next` through as given, so it is made safe here, before any provider sees it.
    async requestMagicLink(input) {
      const next = safeNext(input.next);
      return provider.signIn.magicLink(input.email, next, signInFor(next));
    },

    async startGoogleSignIn(nextPath) {
      const next = safeNext(nextPath);
      return provider.signIn.oauth("google", next, signInFor(next));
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
        const current = await resolve(await requestHeaders());
        if (!current || current.session.acting) return false;
        return provider.password.has(current.session.user.id);
      },

      async set({ currentPassword, newPassword }) {
        if (!provider.password) return { ok: false, code: "unavailable" };
        const headers = await requestHeaders();
        try {
          if ((await resolve(headers))?.session.acting) return { ok: false, code: "unavailable" };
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
        const raw = await provider.getSession(headers);
        if (raw) await provider.assume.endRecords(raw.id);
      } catch (error) {
        // The session still ends; a record left open means it ended without one.
        console.error("[auth] ending the session's records failed", {
          message: errorMessage(error),
        });
      }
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
        return notFoundResponse();
      }
      if (!SERVED_WHILE_ACTING.has(path) && (await resolve(req.headers))?.session.acting) {
        return notFoundResponse();
      }
      const bounded = await withBoundedBody(req);
      return bounded ? provider.handler(bounded) : bodyTooLargeResponse();
    },

    signUp: {
      open: provider.signUp !== undefined,
      async paused() {
        if (!provider.signUp) return false;
        try {
          return await provider.signUp.paused();
        } catch (error) {
          console.error("[auth] reading whether sign-up is paused failed", {
            message: errorMessage(error),
          });
          return false;
        }
      },
    },

    users: provider.users,
  };
}

/**
 * Whether `given` is the preview's sign-in secret, compared in constant time over SHA-256 digests (equal lengths whatever was given). Both are trimmed, as `withoutMailFor` trims the secret it measures; an unset secret matches nothing.
 */
function secretMatches(given: string | undefined, expected: string | undefined): boolean {
  const secret = (expected ?? "").trim();
  if (secret.length === 0) return false;
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest((given ?? "").trim()), digest(secret));
}

/** `TRUSTED_PROXY_HOPS` for `clientIp`, as the core's env fragment reads it: a whole number, 0 when unset or not one. */
function proxyHops(env: EnvSource): number {
  const hops = Number.parseInt(env.TRUSTED_PROXY_HOPS ?? "", 10);
  return hops > 0 ? hops : 0;
}

/** An error's message and its cause's: a failed query's driver error is the cause. */
function errorMessage(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  return error.cause instanceof Error ? `${error.message}: ${error.cause.message}` : error.message;
}

/**
 * The request with a body of at most `MAX_BODY_BYTES`, or null when its body is larger. A `content-length` over the cap is believed and nothing is read; otherwise the body is read until it ends or passes the cap, whatever its `content-length` says, and the request returned carries the bytes read. A request with no body is returned as it is.
 */
async function withBoundedBody(req: Request): Promise<Request | null> {
  if (!req.body) return req;
  if (Number(req.headers.get("content-length")) > MAX_BODY_BYTES) return null;
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      // Not awaited: the answer does not depend on the sender stopping.
      reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  // Built from the parts, not from `req`: Next may hand a route a proxy of its request, which the `Request` constructor does not take.
  return new Request(req.url, {
    method: req.method,
    headers: req.headers,
    body: Buffer.concat(chunks),
    signal: req.signal,
  });
}

/**
 * The request's path in one canonical spelling: percent-decoded, lower-cased, without repeated or trailing slashes. Better Auth serves a path with a trailing slash too, so what is refused is refused in both spellings. It routes none of the others, where this is a backstop: if a router ever does, `/api/auth/sign-in/%65mail/` is still a path that is not served.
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
  Acting,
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
export type { AuthConfig } from "./config.ts";
export { PASSWORD_ROUTES } from "./password-routes.ts";
