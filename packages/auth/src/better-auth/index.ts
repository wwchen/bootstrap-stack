import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import type { Mailer } from "@wwchen/stack-notify";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { nextCookies } from "better-auth/next-js";
import { magicLink } from "better-auth/plugins/magic-link";
import { getTableName } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { validEmail } from "../email.ts";
import { PASSWORD_ROUTES } from "../password-routes.ts";
import type { AuthProvider, AuthResult } from "../types.ts";
import { createAssume } from "./assume.ts";
import { rememberInstance } from "./instance.ts";
import { betterAuthPasswords } from "./password.ts";
import { createLinkLimiter, type LinkLimiter, resolveSignUp, type SignUp } from "./sign-up.ts";
import type { AuthTables, SignUpLimitTable } from "./tables.ts";
import { createUsers, normaliseEmail } from "./users.ts";

/**
 * The self-hosted provider: Better Auth running in the app, over the app's own database. Users, sessions, linked accounts and magic-link tokens live in the tables of `./tables.ts`, and who may sign in is managed by `./users.ts`. This module only configures Better Auth and adapts it to `AuthProvider`.
 *
 * Invite-only unless the app opens sign-up with `signUp`: closed, no sign-in path creates a user, and a person exists because `./users.ts` added them. Open, anyone gets an account by opening an emailed link or by signing in with a Google address Google reports verified; every other way to create a user stays refused, and the mail a stranger's request brings is counted and capped by `./sign-up.ts`. Off unless the app opts in —
 * - `emailAndPassword`: passwords, for an app that keeps them. Sign-up is forced off, and the HTTP password routes stay unserved (`PASSWORD_ROUTES`, refused by `disabledPaths` and again by `createAuth`'s handler): the app reaches them through `StackAuth.signInWithPassword` and `StackAuth.password` (`./password.ts`).
 * Deliberately absent —
 * - the generic OAuth plugin: it registers its providers as first-class social sign-in providers, reachable through /sign-in/social and /sign-in/oauth2, outside the Google settings below;
 * - Better Auth's `admin()` plugin: it serves /api/auth/admin/* (impersonate a user, set a role, remove or create a user) that would bypass the last-admin rule. `users.ts` is the admin API;
 * - `session.cookieCache`: a session cached in a cookie would outlive the user's removal.
 */

export type BetterAuthProviderOptions = BaseOptions &
  (
    | {
        /** `authTables()`. */
        tables: AuthTables;
        /** Open sign-up needs the counting table; omit, or `{ open: false }`, for invite-only. */
        signUp?: { open: false };
      }
    | {
        /** `authTables()`, with the counting table an app with sign-up open exports. */
        tables: AuthTables & { signUpLimit: SignUpLimitTable };
        /** Open: anyone gets an account by opening an emailed link or with a verified Google address; the mail is counted and capped. A value chosen at run time is taken here. */
        signUp?: SignUp;
      }
  );

type BaseOptions = {
  // biome-ignore lint/suspicious/noExplicitAny: the app's schema type is the app's; these tables are ours.
  db: NodePgDatabase<any>;
  /** The app's public origin, e.g. `https://app.example.com`, with the app's `basePath` after it when `next.config.app.ts` sets one: `https://example.com/app`. Cookies are `Secure` when https. */
  baseURL: string;
  /** Better Auth's signing secret (32+ random characters). */
  secret: string;
  mailer: Mailer;
  /** Sign in with Google: for users already added, and with sign-up open for an address Google reports verified. Omit to offer magic links only. */
  google?: { clientId: string; clientSecret: string };
  /** How long a sign-in link works. Defaults to 15 minutes. */
  magicLinkTtlSeconds?: number;
  /**
   * Passwords, for an app that keeps one: enables Better Auth's email and password with sign-up forced off. Reached only in-process, through `StackAuth`; never over HTTP. Omit for none.
   */
  emailAndPassword?: { minPasswordLength?: number; maxPasswordLength?: number };
};

/** The Better Auth instance behind the provider, for in-process calls (`instance.api.*`). Never exported: an app goes through `StackAuth`. */
export type BetterAuthInstance = ReturnType<typeof createInstance>;

const DAY = 60 * 60 * 24;

/**
 * Where `sendMagicLink` puts the link instead of mailing it, while `linkWithoutMail` runs. Module-private: only `linkWithoutMail` opens one, so no request over HTTP and no other caller can turn the mail off.
 */
const withoutMail = new AsyncLocalStorage<{ url: string | null }>();

/** Where the app serves Better Auth, under its `basePath`. */
const AUTH_ROUTES = "/api/auth";

/** The `basePath` in `baseURL`, or "" for an app at the root of its origin. Better Auth also takes the full address of its own routes as a `baseURL`, so `/api/auth` at the end is not part of it. */
function basePathOf(baseURL: string): string {
  if (!URL.canParse(baseURL)) return "";
  const path = new URL(baseURL).pathname.replace(/\/+$/, "");
  return path.endsWith(AUTH_ROUTES) ? path.slice(0, -AUTH_ROUTES.length) : path;
}

/**
 * The request at the address the browser asked for. Next takes the app's `basePath` off the URL it gives a route handler, and Better Auth routes by the whole path of its `baseURL`.
 */
function underBasePath(req: Request, basePath: string): Request {
  const url = new URL(req.url);
  if (basePath === "" || !url.pathname.startsWith(`${AUTH_ROUTES}/`)) return req;
  url.pathname = `${basePath}${url.pathname}`;
  // Built from the parts, not from `req`: Next may hand a route a proxy of its request, which the `Request` constructor does not take.
  const init: RequestInit & { duplex: "half" } = {
    method: req.method,
    headers: req.headers,
    body: req.body,
    signal: req.signal,
    duplex: "half",
  };
  return new Request(url, init);
}

/** The magic-link request `magicLink` and `linkWithoutMail` both make. */
const magicLinkBody = (email: string, next: string, refusedAt: string) => ({
  email,
  callbackURL: next,
  // A second open of a consumed link lands here, with `?error=`.
  errorCallbackURL: refusedAt,
});

export function betterAuthProvider(opts: BetterAuthProviderOptions): AuthProvider {
  const caps = resolveSignUp(opts.signUp);
  const ttlSeconds = opts.magicLinkTtlSeconds ?? 60 * 15;
  let limiter: LinkLimiter | null = null;
  if (caps) {
    const table = opts.tables.signUpLimit;
    if (!table) {
      throw new Error(
        "signUp is open but tables has no signUpLimit: export it from the app's schema and pass it",
      );
    }
    limiter = createLinkLimiter({
      db: opts.db,
      table,
      secret: opts.secret,
      caps,
      windowSeconds: ttlSeconds,
    });
  }
  const basePath = basePathOf(opts.baseURL);
  const auth = createInstance(opts, basePath, ttlSeconds, limiter);
  /** A path of the app, as Next's `redirect()` takes one, as Better Auth must be given it: it redirects to what it gets, and adds no base. */
  const at = (path: string) => `${basePath}${path}`;

  return rememberInstance(
    {
      ...(opts.emailAndPassword ? { password: betterAuthPasswords(auth) } : {}),

      ...(limiter ? { signUp: { paused: limiter.paused } } : {}),

      handler: (req) => auth.handler(underBasePath(req, basePath)),

      async getSession(headers) {
        const current = await auth.api.getSession({ headers });
        if (!current) return null;
        const { user } = current;
        return {
          id: current.session.id,
          impersonatingUserId: current.session.impersonatingUserId ?? null,
          viewAsUser: current.session.viewAsUser === true,
          user: {
            id: user.id,
            email: user.email,
            name: user.name ?? null,
            // Being admin is granted, never assumed.
            role: user.role === "admin" ? "admin" : "user",
            createdAt: user.createdAt,
          },
          createdAt: current.session.createdAt,
          expiresAt: current.session.expiresAt,
        };
      },

      signIn: {
        async magicLink(rawEmail, next, refusedAt) {
          const email = validEmail(rawEmail);
          if (email === null) return { ok: false, code: "invalid_email" };
          return attempt("magic-link request", () =>
            auth.api.signInMagicLink({
              body: magicLinkBody(email, at(next), at(refusedAt)),
              headers: new Headers(),
            }),
          );
        },

        async linkWithoutMail(rawEmail, next, refusedAt) {
          const email = validEmail(rawEmail);
          if (email === null) return null;
          const capture = { url: null as string | null };
          const result = await withoutMail.run(capture, () =>
            attempt("mail-free link request", () =>
              auth.api.signInMagicLink({
                body: magicLinkBody(email, at(next), at(refusedAt)),
                headers: new Headers(),
              }),
            ),
          );
          return result.ok ? capture.url : null;
        },

        async oauth(providerId, next, refusedAt) {
          if (providerId !== "google" || !opts.google) return { ok: false, code: "unavailable" };
          let url: string | undefined;
          const result = await attempt("google sign-in", async () => {
            // Sets the signed state cookie that binds the flow to this browser (via nextCookies).
            ({ url } = await auth.api.signInSocial({
              body: {
                provider: "google",
                callbackURL: at(next),
                errorCallbackURL: at(refusedAt),
                disableRedirect: true,
              },
            }));
          });
          if (!result.ok) return result;
          return url ? { ok: true, redirect: url } : { ok: false, code: "unavailable" };
        },
      },

      async signOut(headers) {
        await auth.api.signOut({ headers });
      },

      users: createUsers(opts.db, opts.tables),

      assume: createAssume(opts.db, opts.tables),
    },
    auth,
  );
}

/** `limiter` is present exactly when sign-up is open; it counts the mail and answers whether a link may be sent. */
function createInstance(
  opts: BetterAuthProviderOptions,
  basePath: string,
  ttlSeconds: number,
  limiter: LinkLimiter | null,
) {
  const { db, tables, mailer } = opts;
  const open = limiter !== null;
  const userModel = getTableName(tables.appUser);
  const ttlMinutes = Math.round(ttlSeconds / 60);

  return betterAuth({
    // Better Auth adds `/api/auth` to an origin and takes a URL with a path as the address of its routes, so one with a base is given whole.
    baseURL:
      basePath === "" ? opts.baseURL : `${new URL(opts.baseURL).origin}${basePath}${AUTH_ROUTES}`,
    secret: opts.secret,
    database: drizzleAdapter(db, {
      provider: "pg",
      // Better Auth owns these four tables. Sign-in's own columns on `session` (the acting state) are declared to it as fields it never takes from a caller, and only the stack writes them.
      schema: {
        [userModel]: tables.appUser,
        session: tables.session,
        account: tables.account,
        verification: tables.verification,
      },
    }),
    // Better Auth answers these 404 over HTTP (in-process `auth.api` calls are unaffected); with passwords off its own `enabled: false` is not what keeps them closed.
    disabledPaths: [...PASSWORD_ROUTES],
    // Off unless asked for. On, it never signs anyone up: a password belongs to an existing user.
    emailAndPassword: opts.emailAndPassword
      ? {
          enabled: true,
          disableSignUp: true,
          ...(opts.emailAndPassword.minPasswordLength !== undefined
            ? { minPasswordLength: opts.emailAndPassword.minPasswordLength }
            : {}),
          ...(opts.emailAndPassword.maxPasswordLength !== undefined
            ? { maxPasswordLength: opts.emailAndPassword.maxPasswordLength }
            : {}),
        }
      : { enabled: false },
    ...(opts.google
      ? {
          socialProviders: {
            google: {
              clientId: opts.google.clientId,
              clientSecret: opts.google.clientSecret,
              // Closed, Google never creates a user: an email nobody added is refused with `signup_disabled`. Open, it creates one for an address Google reports verified (`validateUserInfo` refuses the rest).
              disableImplicitSignUp: !open,
              disableSignUp: !open,
            },
          },
        }
      : {}),
    account: {
      // The first Google sign-in for an added email attaches a Google `account` row to that user — only when Google reports the email verified. Google is deliberately NOT a trusted provider: trusting it would skip that check and let an unverified Google address claim an added user. Refused, it lands where a refused sign-in does, with `error=account_not_linked`. Linking also requires the Google email to equal the user's (`allowDifferentEmails` stays off).
      accountLinking: { enabled: true },
      // Google signs people in; the app never calls Google for them, so its tokens are not kept (see `databaseHooks.account`). Nothing to refresh on sign-in either.
      updateAccountOnSignIn: false,
    },
    user: {
      modelName: userModel,
      // `role` is a column Better Auth reads and returns but never takes from a caller (`input: false`): only ./users.ts sets it.
      additionalFields: {
        role: { type: "string", required: false, input: false, defaultValue: "user" },
      },
      // The backstop: Better Auth runs this check before it creates a user by any route, the id-token path of /sign-in/social included, so whatever a route's own settings or a caller's `requestSignUp` allow, no user is created here but as this says. Closed, it refuses every method. Open, it lets an opened magic link through, and Google only for an address Google reports verified; any other method is refused. Better Auth also runs it for linking an account and for sign-in, which this one allows.
      validateUserInfo: async ({ user, source }) => {
        if (source.action !== "create-user") return undefined;
        if (open && source.method === "magic-link") return undefined;
        if (open && source.method === "oauth") {
          return user.emailVerified === true
            ? undefined
            : { error: "email_not_verified", errorDescription: "email not verified" };
        }
        return { error: "signup_disabled", errorDescription: "signup disabled" };
      },
    },
    session: {
      // Database sessions: every request reads the row, so deleting it signs the person out.
      expiresIn: 30 * DAY,
      updateAge: DAY, // refreshed on use once older than a day
      // The acting state, read with the session row and returned on it. Never taken from a caller (`input: false`): only the stack sets it.
      additionalFields: {
        impersonatingUserId: { type: "string", required: false, input: false },
        viewAsUser: { type: "boolean", required: false, input: false, defaultValue: false },
      },
    },
    hooks: {
      // The magic-link plugin stores a request's email and name before it calls `sendMagicLink`, at any length, so both are bounded here. Better Auth runs this before every endpoint, over HTTP and in-process alike, ahead of the endpoint's own check of its body: a field that is not a string is left for that check to refuse.
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path !== "/sign-in/magic-link") return;
        const body = ctx.body as { email?: unknown; name?: unknown } | undefined;
        if (typeof body?.email === "string" && validEmail(body.email) === null) {
          throw APIError.fromStatus("BAD_REQUEST", {
            message: "Invalid email",
            code: "INVALID_EMAIL",
          });
        }
        // Set on the body itself: Better Auth merges a body a hook returns over the request's own, so one returned without a name would keep the caller's. Closed, a link creates no user, so a name has no use.
        if (typeof body?.name === "string") body.name = open ? boundedName(body.name) : undefined;
      }),
    },
    databaseHooks: {
      user: {
        // A user Better Auth creates is named as typed, trimmed and cut to 100 characters, or for the part of the address before `@` when no name was given.
        create: {
          before: async (row) => {
            const name = typeof row.name === "string" ? boundedName(row.name) : "";
            return { data: { ...row, name: name === "" ? row.email.split("@")[0] : name } };
          },
        },
        // Open, anyone can hold a session, and /update-user writes `name` and `image` as sent, of any type: a name it carries is trimmed and cut to 100 characters, and one that is not a string is refused (400); an image that is not a string of at most 2,048 characters is stored as null. Only those two keys are touched, and an update that carries neither (Better Auth's own, such as marking an email verified) passes as it was. Closed, nothing is changed.
        update: {
          before: async (row) => {
            if (!open) return undefined;
            const data: { name?: string; image?: null } = {};
            if (row.name !== undefined) {
              if (typeof row.name !== "string") {
                throw APIError.fromStatus("BAD_REQUEST", { message: "name must be a string" });
              }
              data.name = boundedName(row.name);
            }
            if (
              row.image !== undefined &&
              row.image !== null &&
              !(typeof row.image === "string" && row.image.length <= MAX_IMAGE_LENGTH)
            ) {
              data.image = null;
            }
            return Object.keys(data).length === 0 ? undefined : { data };
          },
        },
      },
      // Better Auth stores no third-party API token (security rule 7): a provider's access, refresh and id tokens are dropped before every account write.
      account: {
        create: { before: async (row) => ({ data: withoutTokens(row) }) },
        update: { before: async (row) => ({ data: withoutTokens(row) }) },
      },
    },
    advanced: {
      // An app that sets Next's `trailingSlash` has every request here sent to its path with a slash at the end: an emailed link, Google's answer, sign-out. With this, Better Auth serves both spellings of a path; without it, that one is a 404.
      skipTrailingSlashes: true,
      // `appUser.id` is a uuid column, and app tables' foreign keys point at it. Generated here for all four tables: Better Auth's `"uuid"` setting leaves it to a database default, which the text ids of `session`, `account` and `verification` do not have.
      database: { generateId: () => randomUUID() },
      defaultCookieAttributes: {
        httpOnly: true,
        // A magic link is a top-level navigation from a mail client; `strict` would drop the session on that first request.
        sameSite: "lax",
        path: "/",
        secure: opts.baseURL.startsWith("https://"),
      },
    },
    // Off: Better Auth's limiter keys on the client's address, which nothing here trusts, and never sees in-process `auth.api` calls. With sign-up open the mail is counted in `./sign-up.ts`, whichever way the request came.
    rateLimit: { enabled: false },
    // Only password sign-in logs the refusals it filters; without passwords Better Auth logs as it does by default.
    ...(opts.emailAndPassword ? { logger: { log: logWithoutSignInDetail } } : {}),
    plugins: [
      magicLink({
        expiresIn: ttlSeconds, // and single use
        // Closed, opening a link never creates a user: a user row is added out of band (./users.ts). Open, it creates one for the address the link was mailed to.
        disableSignUp: !open,
        // The token is stored hashed, so a copy of the database (every dev branch is one) holds no link that works.
        storeToken: "hashed",
        sendMagicLink: async ({ email, url }, ctx) => {
          // The plugin calls this for EVERY address and then answers 200 either way, so the enumeration guard lives here: whether a mail goes out is decided here, and every address gets the same answer. Resolved through Better Auth's own adapter, not a query in this layer.
          const address = normaliseEmail(email);
          const user = (await ctx?.context.internalAdapter.findUserByEmail(address))?.user;

          // Inside `linkWithoutMail`: the link is handed back for a user, not mailed, and nothing is counted.
          const capture = withoutMail.getStore();
          if (capture) {
            if (user) capture.url = url;
            return;
          }

          const text = `Sign in: ${url}\n\nThe link works once and expires in ${ttlMinutes} minutes.`;

          // Closed: only a user is sent a link; an unknown address is sent nothing.
          if (!limiter) {
            if (!user) return;
            await mailer.send({ to: user.email, subject: "Your sign-in link", text });
            return;
          }

          // Open: the request is counted before anything is sent; a count that cannot be written throws, and nothing is sent. A request held back by a cap answers as a mailed one.
          if (!(await limiter.admit(address, Boolean(user)))) return;
          await mailer.send({
            to: user ? user.email : address,
            subject: "Your sign-in link",
            text: `${text}\n\nIf you didn't ask for this link, you can ignore this email.`,
          });
        },
      }),
      // Last: lets a server action that signs someone in or out set Better Auth's cookies.
      nextCookies(),
    ],
  });
}

const MAX_NAME_LENGTH = 100;
const MAX_IMAGE_LENGTH = 2_048;

/** A name as stored: trimmed and cut to `MAX_NAME_LENGTH` characters. */
function boundedName(name: string): string {
  return name.trim().slice(0, MAX_NAME_LENGTH);
}

const TOKEN_COLUMNS = [
  "accessToken",
  "refreshToken",
  "idToken",
  "accessTokenExpiresAt",
  "refreshTokenExpiresAt",
] as const;

function withoutTokens<T extends Record<string, unknown>>(row: T): T {
  const copy: Record<string, unknown> = { ...row };
  for (const column of TOKEN_COLUMNS) if (column in copy) copy[column] = null;
  return copy as T;
}

/**
 * Better Auth's warnings on a refused password sign-in, one per reason. Dropped: logged, they would tell an unknown email from a wrong password, which the answer never does.
 */
const SIGN_IN_REFUSALS: ReadonlySet<string> = new Set([
  "User not found",
  "Password not found",
  "Invalid password",
]);

/** Better Auth's log, through the console as its default logger writes it, less `SIGN_IN_REFUSALS`. */
function logWithoutSignInDetail(
  level: "debug" | "info" | "warn" | "error",
  message: string,
  ...args: unknown[]
): void {
  if (SIGN_IN_REFUSALS.has(message)) return;
  const write = level === "error" ? console.error : level === "warn" ? console.warn : console.log;
  write(`${level.toUpperCase()} [Better Auth]: ${message}`, ...args);
}

/**
 * Runs a Better Auth call. A refusal says nothing about the address (every 4xx and 5xx is `unavailable`). The log line carries the status and message, never the address the caller typed (the mailer redacts addresses from a Resend refusal).
 */
async function attempt(what: string, call: () => Promise<unknown>): Promise<AuthResult> {
  try {
    await call();
    return { ok: true };
  } catch (error) {
    const status = error instanceof APIError ? error.statusCode : 500;
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[auth] ${what} failed`, { status, message });
    return { ok: false, code: "unavailable" };
  }
}

export type { SignUp } from "./sign-up.ts";
export { type AuthTables, authTables, type SignUpLimitTable } from "./tables.ts";
export { DuplicateUserError, LastAdminError, normaliseEmail, UserNotFoundError } from "./users.ts";
