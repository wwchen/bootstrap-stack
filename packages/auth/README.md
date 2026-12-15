# @wwchen/stack-auth

Sessions and invite-only sign-in for Next.js apps: `createAuth` over a provider, the Better Auth provider that runs in the app over its own database, and the `proxy.ts` helpers. Sign-in never creates users: every user is added first, has an email, and the email is unique, trimmed and lower-cased.

Peers: [`@wwchen/stack`](../stack) and [`@wwchen/stack-db`](../db), at this package's version, and `next` and `drizzle-orm`, at the exact versions in this package's `package.json`. Mail goes out through [`@wwchen/stack-notify`](../notify).

| Import | What it gives you |
| --- | --- |
| `@wwchen/stack-auth` | `createAuth`: sessions, `gate({ admin })` (the session gate for `apiHandler`: 401 without a session, 404 to a non-admin on an admin gate), sign-in and sign-out, password sign-in and changes (`signInWithPassword`, `password.has`, `password.set`), `PasswordSetResult`, `PASSWORD_ROUTES` (Better Auth's password routes, none served over HTTP), `waitForMagicLink` for tests and e2e, and the assume roles below (`Session.acting`, `ReadOnlySessionError`, `auth.assume`, `auth.withoutMail`, `auth.signInWithoutMail`) |
| `@wwchen/stack-auth/better-auth` | `betterAuthProvider` (magic link, optional Google for existing users, opt-in `emailAndPassword` reached through `createAuth`'s `signInWithPassword` and `password`), `authTables`, the user-management errors |
| `@wwchen/stack-auth/env` | `authEnv`, the env fragment for `defineEnv`: `BETTER_AUTH_SECRET` (required in production), `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` (both or neither), `PREVIEW_SIGN_IN_SECRET` (optional, at least 32 characters, for Preview only); its test values, a test-only secret, reach the app's tests through `stackVitestConfig(…, { fragments })` |
| `@wwchen/stack-auth/proxy` | `sessionProxy` and `proxyMatcher` for the app's `src/proxy.ts` |
| `@wwchen/stack-auth/stack` | `authSettings({ auth, publicPaths, assume })` for the app's `stack.config.ts`, and the default export, sign-in's factory, which needs those settings: the `user:create` and `user:role` commands, its `stack doctor` checks, and sign-in's agent rules and `.env.example` variables, written by `stack sync`; `auth` loads the app's auth object, only when a command runs |

An app reaches Better Auth only through `createAuth`: the provider does not hand out the instance behind it. A session carries `createdAt`, when it signed in, which decides whether a password may be replaced without the current one.

## What it adds to an app

- Commands: `stack user:create` and `stack user:role` (below).
- `stack doctor` checks: a warning when `BETTER_AUTH_SECRET` or `GOOGLE_CLIENT_SECRET` is one variable for Production and Preview, and the three about `PREVIEW_SIGN_IN_SECRET` (below).
- Files it owns, written by `stack sync` and recorded in `stack.files.json`: `src/proxy.ts`, `src/app/api/auth/[...all]/route.ts`, `src/app/api/auth/without-mail/route.ts`, `src/lib/assume.ts`, `src/app/(auth)/actions.ts` and the components `src/app/(auth)/assume-banner.tsx`, `assume-picker.tsx` and `sign-in-without-mail.tsx`. The routes, the actions and the components import the app's `auth` from `src/lib/auth.ts` (below).
- Pages anyone may see: every page outside `/api` and `/sign-in` sends a visitor without a session to `/sign-in`, except the paths in `authSettings`'s `publicPaths`, which `stack sync` writes into `src/proxy.ts`. Each path covers itself and everything under it; `/` covers only the home page. For example, `authSettings({ auth: () => import("./src/lib/auth.ts").then((m) => m.auth), publicPaths: ["/", "/privacy"] })`. A path that is not `/` or `/`-separated letters, digits and `- . _ ~` with no trailing `/` stops every `stack` command and names the path.
- A `stack check` check that the app has `src/lib/auth.ts`, which names it when it is missing.
- Blocks in `AGENTS.md`, `CLAUDE.md` and `.env.example`, and its env fragment, `authEnv`, in the generated `src/stack/env.ts`.
- No build step. It needs its settings in `stack.config.ts` and refuses to build without them.

## Files the app writes

`src/lib/auth.ts` is the app's own code, which `stack sync` never writes: it exports `auth`, the app's one `createAuth` object. Sign-in's route (`auth.handler`) and sign-in actions import it as `@/lib/auth`, and `stack.config.ts`'s `authSettings` loader imports it for `stack user:create` and `stack user:role`. `stack check` names it when it is missing (`@wwchen/stack-auth: src/lib/auth.ts: missing: …`), and the template writes it for an app with sign-in. It takes the app's database client (`src/lib/db.ts`), sign-in's tables from its schema (`export const { appUser, session, account, verification, assumeEvent } = authTables()` in `src/db/schema.ts`, with `authTables` from `@wwchen/stack-auth/better-auth`), its `env` and its mailer (`src/lib/mail.ts`: `export const mailer = mailerFromEnv(env)`, with `mailerFromEnv` from `@wwchen/stack-notify`):

```ts
// The app's one auth object. Imported by the CLI (`stack user:create`, through `stack.config.ts`'s `authSettings` loader) with Node's type stripping: relative `.ts` imports only.
import { createAuth } from "@wwchen/stack-auth";
import { betterAuthProvider } from "@wwchen/stack-auth/better-auth";
import { account, appUser, assumeEvent, session, verification } from "../db/schema.ts";
import { db } from "./db.ts";
import { env } from "./env.ts";
import { mailer } from "./mail.ts";

export const auth = createAuth({
  provider: betterAuthProvider({
    db,
    tables: { appUser, session, account, verification, assumeEvent },
    baseURL: env.APP_URL,
    secret: env.BETTER_AUTH_SECRET,
    mailer,
  }),
  // The settings `stack sync` writes to `src/lib/assume.ts` from `stack.config.ts`.
  assume,
});
```

`assume` is required, so an app whose auth object does not pass it fails typecheck instead of running the defaults while `stack.config.ts` says otherwise.

## Commands

With `defineStack({ settings: [authSettings({ auth: () => import("./src/lib/auth.ts").then((m) => m.auth) })] })` in the app's `stack.config.ts`:

| Command | Does |
|---|---|
| `stack user:create <email> [--admin] [--preview]` | adds a user through the app's auth object; `--preview` adds your own email to the shared `preview` branch so you can sign in on a preview (`docs/runbook.md`, "Signing in on a preview") |
| `stack user:role <email> <admin\|user> [--preview]` | changes a user's role through the app's auth object; never leaves the app without an admin |

Both work on your Neon dev branch, as `stack with-neon` does, unless `DATABASE_URL` or `ENV_FILE` names another database; the app's `.env` fills in only what is still unset.

`stack doctor` (from [`@wwchen/stack-infra`](../infra)) runs auth's checks too: a warning when `BETTER_AUTH_SECRET` or `GOOGLE_CLIENT_SECRET` is one variable for Production and Preview, and the three below.

## Assume roles: view as a user, impersonate, sign in without mail

Three abilities, each set per environment in `stack.config.ts`:

- **View as a user:** an admin sees the app as a plain user and switches back.
- **Impersonate:** an admin becomes another person, to see what they see (`"see"`) or to do what they can do (`"act"`).
- **Sign in without mail:** in a lower environment, sign in as an existing user with no magic link: a developer, or an e2e test. It is never available in production.

"Acting" covers viewing as a user and impersonating. Only an admin can start either: the real user's stored role decides every start and every request, and an admin demoted with `stack user:role` while acting is their own self at the next request.

### Settings

`authSettings({ auth, assume })` in `stack.config.ts`. Every key and every environment is optional; what you leave out takes the default shown:

```ts
authSettings({
  auth: () => import("./src/lib/auth.ts").then((m) => m.auth),
  assume: {
    viewAsUser: { production: true, preview: true, development: true },
    impersonate: { production: "see", preview: "act", development: "act" },
    signInWithoutMail: { preview: "secret", development: true },
  },
})
```

- `viewAsUser[env]`: `true` or `false`. Viewing as a user changes the role the app sees, not what may be written: the admin still writes as themselves. Only `"see"` is read-only.
- `impersonate[env]`: `false` (off), `"see"` (looks only) or `"act"` (does what the person can do).
- `signInWithoutMail`: `preview` is `false`, `"secret"` or `true`; `development` is `true` or `false`. It has no `production` key: the type does not accept one, and a `production` key stops every `stack` command with a message saying so.
- An unknown key or an unsupported value stops every `stack` command and names the key.

`stack sync` writes the resolved settings, defaults included, to `src/lib/assume.ts`, so the running app reads them without loading `stack.config.ts`; `src/lib/auth.ts` passes them to `createAuth({ assume })`. Change `stack.config.ts`, run `stack sync`, deploy. A session that is acting in a mode the settings no longer allow is treated as not acting at its next request.

The environment is `VERCEL_ENV` where it is set (`production`, `preview`, `development`; any other value counts as production), else `production` when `NODE_ENV=production` (a self-hosted build) and `development` otherwise.

So `next start`, or any production build run on your machine with no `VERCEL_ENV`, counts as production, since Next runs it with `NODE_ENV=production`: impersonation follows production's setting (`"see"` by default) and signing in without mail is off, even against a local database. To try a production build locally with development's settings, run it with `VERCEL_ENV=development`: impersonation, viewing as a user and signing in without mail then follow `development` (signing in without mail still only on a database that is not production's). `NODE_ENV` stays `production`, so everything else, required variables included, behaves as production does.

### What an acting session is

`auth.getSession()` returns the effective session: while impersonating, `user` is that person with their role; while viewing as a user, `user` is the admin with role `user`. `session.acting` is set only while acting and holds the real user and the mode (`"view_as_user"`, `"see"` or `"act"`; the impersonation's mode is the environment's setting at this request, not stored). `requireAdmin()` and `gate({ admin: true })` judge the effective role. Starting one ends the other, and signing out ends both.

Acting state is two columns on the session row (`impersonating_user_id`, which `on delete set null` ends when the person is deleted, and `view_as_user`), so it ends with the session. Every start, and every mail-free sign-in, is a row in `assume_event` (the real user and the person acted as, copied emails, the kind, the mode, the environment, started and ended times, and for a mail-free sign-in the client's address); stopping and signing out end the row, and an acting row left with no end means its session ended without one (expired, or its end failed to write). A `sign_in_without_mail` row is different: it records a link handed out, has no session (`session_id` is null) and never ends.

While acting in `"see"`:

- `getSession` and `requireSession` throw `ReadOnlySessionError` in a request that may write, so a write that reads its session stops before it is made: in `"see"` an app's server actions are off, reads included. A request may write when it carries Next's `next-action` header (a server action), or a body: a non-empty `content-type` (a form post, which Next runs as an action with no header when it is posted before the page's JavaScript loads, or a route handler's JSON post), a `content-length` other than 0, or a `transfer-encoding`. A page render, an RSC fetch and a GET carry none of these, so pages, GET routes and links are the way to look around. A route handler passes the `Request` (`auth.getSession(request)`), and then any method but GET and HEAD may write too, a body-less `DELETE` included;
- `gate()` answers `403 { error: { code: "read_only", message: "This session may only read." } }` to any method but GET and HEAD, which `apiHandler` passes through.

A route handler in `apiHandler` that reads the session in such a request answers `ReadOnlySessionError` as the same 403 `read_only` (`apiHandler` tells it by its `name`); a route handler outside `apiHandler` catches it itself, or it is a 500.

A route handler that passes only `request.headers`, which carry no method, reads the session without a throw on a body-less request (a plain `DELETE`) when it skips `gate()`, and so does a route handler that writes on a GET: pass the `Request`, and check `session.acting` in a handler that writes on a GET.

In every acting mode:

- Better Auth's own routes under `/api/auth` answer 404 but for reading the session and signing out, since they act on the admin's session. That includes a magic link's verify route and Google's callback: an acting admin stops acting (`Back to me`) before following a sign-in link;
- `password.has` is `false` and `password.set` is `unavailable`;
- connecting an account is refused: the template's connect routes check `session.acting` (start lands on `next` with `result=acting`; the callback stores nothing).

### Files and components

`stack sync` writes `src/lib/assume.ts`, the actions `impersonate`, `viewAsUser` and `stopActing` in `src/app/(auth)/actions.ts`, and three components. There is no HTTP route for starting to act: the actions, through `auth.assume.impersonate(email)`, `auth.assume.viewAsUser()` and `auth.assume.stop()`, are the only door. `stop` works for any signed-in user, in every environment and configuration.

| Component | Where | Shows |
| --- | --- | --- |
| `AssumeBanner` | in the `(app)` layout, above the header | whenever `session.acting` is set: `Impersonating <email> (see only)`, `Impersonating <email>` or `Viewing as a user`, with a `Back to me` button |
| `AssumePicker` | in the `(app)` layout's header | to an admin, where the settings allow it: an email to impersonate and a switch to view as a user |
| `SignInWithoutMail` | on the sign-in page | where signing in without mail is allowed: an email and, on a preview that needs it, the secret |

The template places all three. An existing app places them by hand: [`docs/upgrading.md`](../../docs/upgrading.md), "0.14".

### Signing in without mail

It is the magic-link flow with the link handed back instead of mailed, so everything a magic link refuses, this refuses: it signs in as an existing user by email and never creates one. `auth.withoutMail()` says how it is available here: `false`, `"open"` or `"secret"`; `auth.signInWithoutMail({ email, next?, secret?, clientAddress? })` returns the link as `redirect`, or `unavailable` where it is not allowed, or `refused` for an unknown email or a missing or wrong secret.

It is refused, whatever the settings:

- in production (by type and at runtime);
- when the database is production's endpoint, or cannot be told apart from it: a remote database with `PRODUCTION_DATABASE_HOST` unset or not a host, a connection string that does not parse, or one whose query names its host (`?host=` or `?hostaddr=`, which pg connects to instead of the host the URL shows). `PRODUCTION_DATABASE_HOST` is read as `assertDevDatabase` reads it: a host, a host with a port, either with a trailing dot, or a connection string. Only a loopback database (a local Postgres, the tests' PGlite) or a remote one known not to be production's passes. So local tooling pointed at production (`ALLOW_REMOTE_DATABASE=1`, `ENV_FILE`) never signs in as production's users.

On a preview with `signInWithoutMail.preview: "secret"`, it also needs `PREVIEW_SIGN_IN_SECRET`: at least 32 characters (the stack has no rate limiter), compared in constant time, set for Preview and never for Production. With the variable unset or too short, `"secret"` is off. Development needs no secret.

Two ways in:

- the form on the sign-in page, which posts `email`, `secret` and `next` natively to `/api/auth/without-mail` (never through a server action: Next fetches a same-host redirect from an action itself, which would spend the single-use link) and follows the 303 to the link; a form posted from anywhere but the app's own pages (`Origin`, or without it `Sec-Fetch-Site`, not this site) is a 404;
- `POST /api/auth/without-mail` for tests and scripts: JSON `{ "email", "next"? }` as `application/json` (any other media type is a 404) and, on a preview, the `x-preview-sign-in-secret` header. It answers `303` to the sign-in link, which the client follows to get the session cookie, and `404` wherever signing in without mail is off and for every refusal. `next` that points off-site lands on `/`. The runbook has a `curl` example (`docs/runbook.md`, "Signing in on a preview").

### Doctor checks

| Severity | Finding |
| --- | --- |
| error | `PREVIEW_SIGN_IN_SECRET` targets Production |
| warning | `signInWithoutMail.preview` is `"secret"` and no `PREVIEW_SIGN_IN_SECRET` targets Preview: signing in without mail is off on previews |
| warning | `signInWithoutMail.preview` is `true`: anyone who reaches a preview signs in as anyone, behind only Vercel's Deployment Protection |

### Agent rules

The rules an app's agents follow are in sign-in's block of `CLAUDE.md` and `AGENTS.md` (`packages/auth/blocks/CLAUDE.md`, rules 7 to 9).
