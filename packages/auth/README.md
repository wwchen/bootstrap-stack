# @wwchen/stack-auth

Sessions and sign-in for Next.js apps, invite-only unless the app opens sign-up: `createAuth` over a provider, the Better Auth provider that runs in the app over its own database, and the `proxy.ts` helpers. Every user has an email, and the email is unique, trimmed and lower-cased. In an invite-only app sign-in never creates a user: every user is added first. In an app that opens sign-up, sign-in creates one for an address its holder proved ("Open sign-up", below).

Peers: [`@wwchen/stack`](../stack) and [`@wwchen/stack-db`](../db), at this package's version, and `next` and `drizzle-orm`, at the exact versions in this package's `package.json`. Mail goes out through [`@wwchen/stack-notify`](../notify).

| Import | What it gives you |
| --- | --- |
| `@wwchen/stack-auth` | `createAuth`: sessions, `gate({ admin })` (the session gate for `apiHandler`: 401 without a session, 404 to a non-admin on an admin gate), sign-in and sign-out, password sign-in and changes (`signInWithPassword`, `password.has`, `password.set`), `PasswordSetResult`, `PASSWORD_ROUTES` (Better Auth's password routes, none served over HTTP), `auth.signUp` (whether sign-up is open, and whether it is paused for the day), `auth.signInPath` (the sign-in page's address, below), `waitForMagicLink` for tests and e2e, and the assume roles below (`Session.acting`, `ReadOnlySessionError`, `auth.assume`, `auth.withoutMail`, `auth.signInWithoutMail`) |
| `@wwchen/stack-auth/better-auth` | `betterAuthProvider` (magic link, optional Google, opt-in `signUp` that opens sign-up, opt-in `emailAndPassword` reached through `createAuth`'s `signInWithPassword` and `password`), `authTables`, the user-management errors |
| `@wwchen/stack-auth/env` | `authEnv`, the env fragment for `defineEnv`: `BETTER_AUTH_SECRET` (required in production), `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` (both or neither), `PREVIEW_SIGN_IN_SECRET` (optional, at least 32 characters, for Preview only); its test values, a test-only secret, reach the app's tests through `stackVitestConfig(…, { fragments })` |
| `@wwchen/stack-auth/proxy` | `sessionProxy` and `proxyMatcher` for the app's `src/proxy.ts` |
| `@wwchen/stack-auth/stack` | `authSettings({ auth, signInPath, publicPaths, assume })` for the app's `stack.config.ts`, and the default export, sign-in's factory, which needs those settings: the `user:create`, `user:first-admin`, `user:role` and `user:remove` commands, its `stack doctor` checks, and sign-in's agent rules and `.env.example` variables, written by `stack sync`; `auth` loads the app's auth object, only when a command runs |

An app reaches Better Auth only through `createAuth`: the provider does not hand out the instance behind it. A session carries `createdAt`, when it signed in, which decides whether a password may be replaced without the current one.

`auth.handler` serves Better Auth's routes under `/api/auth`, but for the password routes (404). What a request to them may carry is bounded, since some of it is stored before anyone is signed in: a body over 16 KiB is refused with 413 (`body_too_large`), whatever the route. An email is at most 254 characters wherever one comes in: a link request for a longer one answers 400 (`invalid_email` from the sign-in page's action), and `stack user:create` refuses to add one. The `name` a link request may carry is dropped with sign-up closed, where a link creates no user, and trimmed and cut to 100 characters with it open. The path a sign-in returns to (`next`) is what `safeNext` keeps of it, for every provider: a path on this site of at most 2,048 characters.

## What it adds to an app

- Commands: `stack user:create`, `stack user:first-admin`, `stack user:role` and `stack user:remove` (below).
- `stack doctor` checks: a warning when `BETTER_AUTH_SECRET` or `GOOGLE_CLIENT_SECRET` is one variable for Production and Preview, and the three about `PREVIEW_SIGN_IN_SECRET` (below).
- Files it owns, written by `stack sync` and recorded in `stack.files.json`: `src/proxy.ts`, `src/app/api/auth/[...all]/route.ts`, `src/app/api/auth/without-mail/route.ts`, `src/app/(auth)/actions.ts` and the components `src/app/(auth)/assume-banner.tsx`, `assume-picker.tsx` and `sign-in-without-mail.tsx`. The routes, the actions and the components import the app's `auth` from `src/lib/auth.ts` (below), and `src/proxy.ts` the settings from `src/stack/settings.ts`.
- The request hook, `src/proxy.ts`: every page sends a visitor without a session to the sign-in page, but for the sign-in page itself and the pages the app opens to anyone ("The sign-in page's address, and the pages anyone may see", below).
- A `stack check` check that the app has `src/lib/auth.ts`, which names it when it is missing.
- Blocks in `AGENTS.md`, `CLAUDE.md` and `.env.example`, its env fragment, `authEnv`, in the generated `src/stack/env.ts`, and its settings, `authConfig`, in the generated `src/stack/settings.ts`: all that `stack.config.ts` gives it but the `auth` loader, defaults included.
- No build step. It needs its settings in `stack.config.ts` and refuses to build without them.

## In `stack launch`

Sign-in brings to [`stack launch`](../infra/README.md#stack-launch) `BETTER_AUTH_SECRET`, made for Production and for Preview; `PREVIEW_SIGN_IN_SECRET` for Preview, when `assume.signInWithoutMail.preview` is `"secret"`; in an app whose `src/lib/auth.ts` names `GOOGLE_CLIENT_ID`, a step that shows Google's redirect address and takes the two keys for Production, which can be skipped; and production's first admin, asked for or given by `--admin`, made after the first deploy with `stack user:first-admin` while nobody is one.

## Files the app writes

`src/lib/auth.ts` is the app's own code, which `stack sync` never writes: it exports `auth`, the app's one `createAuth` object. Sign-in's route (`auth.handler`) and sign-in actions import it as `@/lib/auth`, and `stack.config.ts`'s `authSettings` loader imports it for `stack user:create`, `stack user:first-admin`, `stack user:role` and `stack user:remove`. `stack check` names it when it is missing (`@wwchen/stack-auth: src/lib/auth.ts: missing: …`), and the template writes it for an app with sign-in. It takes the app's database client (`src/lib/db.ts`), sign-in's tables from its schema (`export const { appUser, session, account, verification, assumeEvent } = authTables()` in `src/db/schema.ts`, with `authTables` from `@wwchen/stack-auth/better-auth`), its `env` and its mailer (`src/lib/mail.ts`: `export const mailer = mailerFromEnv(env)`, with `mailerFromEnv` from `@wwchen/stack-notify`):

```ts
// The app's one auth object. Imported by the CLI (`stack user:create`, through `stack.config.ts`'s `authSettings` loader) with Node's type stripping: relative `.ts` imports only.
import { createAuth } from "@wwchen/stack-auth";
import { betterAuthProvider } from "@wwchen/stack-auth/better-auth";
import { account, appUser, assumeEvent, session, verification } from "../db/schema.ts";
import { authConfig } from "../stack/settings.ts";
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
  // `stack.config.ts`'s settings for sign-in, which `stack sync` writes to `../stack/settings.ts`: the sign-in page's address, the pages anyone may see, and who may view the app as a user, impersonate someone and sign in without mail.
  config: authConfig,
});
```

`config` is required, so an app whose auth object does not pass it fails typecheck instead of running the defaults while `stack.config.ts` says otherwise.

**An app that sets Next's `basePath`** adds it to `baseURL`: with `basePath: "/app"` in `next.config.app.ts`, ``baseURL: `${env.APP_URL}/app` ``, where `APP_URL` is still the origin alone. Mailed links, Google's redirect URI (register `https://<host>/app/api/auth/callback/google` with Google) and the page a sign-in lands on are then under it. `next` and `signInPath` are written without it, as in Next's own `redirect()`. Two things do not follow it: the sign-in page's form for signing in without mail, which posts to `/api/auth/without-mail` at the origin (a JSON request to the route under the base works), and Next's answer to a server action whose form is posted before the page's JavaScript loads, a redirect to the path without the base. `trailingSlash` needs nothing: `/api/auth/*` is served with and without the slash.

## The sign-in page's address, and the pages anyone may see

Both are settings in `stack.config.ts`. Run `stack sync` after a change to either:

```ts
authSettings({
  auth: () => import("./src/lib/auth.ts").then((m) => m.auth),
  signInPath: "/login",
  publicPaths: ["/", "/privacy"],
})
```

`signInPath` is the address people see for the sign-in page, `/sign-in` by default.

- **The page's file does not move.** It stays `src/app/(auth)/sign-in/page.tsx`, and the request hook serves it at the address. A page of the app's own at that address is hidden by it.
- **`/sign-in` leads to the address,** with its query, so a bookmark, a link mailed earlier and a `/sign-in` written in the app's own code all arrive.
- **It is one path, and opens nothing under it:** with `/account` as the address, `/account/settings` is the app's own page and asks for a session like any other. What is under `/sign-in` stays where it is and open, whatever the address.
- **Everything sign-in sends to the page goes to the address:** a visitor without a session, a sign-out, a refused link or sign-in. The app's own code, its tests among it, reads the address as `auth.signInPath`.
- **What is refused:** an address is one or more `/`-separated segments of letters, digits and `- _ ~`, with no trailing `/`. `/`, anything under `/api` or `/_next`, and anything under `/sign-in` but `/sign-in` itself stop every `stack` command, and the message names the address. Better Auth's own routes, under `/api/auth/sign-in`, are not the page and do not follow the setting.

`publicPaths` are the pages a visitor without a session may see, none by default.

- **Each path covers itself and everything under it,** the pages added there later included; `/` covers only the home page. List the narrowest path: whatever is under it is open to the internet unless the page asks for a session itself.
- **It opens the request hook, not the page.** A page that calls `auth.requireSession()`, or whose layout does, as the template's `(app)` layout does, still sends a visitor to sign in, so a public page goes outside that layout.
- **What is refused:** a path that is not `/` or `/`-separated letters, digits and `- . _ ~` with no trailing `/` stops every `stack` command, and the message names the path.

## Commands

With `defineStack({ settings: [authSettings({ auth: () => import("./src/lib/auth.ts").then((m) => m.auth) })] })` in the app's `stack.config.ts`:

| Command | Does |
|---|---|
| `stack user:create <email> [--admin] [--preview]` | adds a user through the app's auth object; `--preview` adds your own email to the shared `preview` branch so you can sign in on a preview (`docs/runbook.md`, "Signing in on a preview") |
| `stack user:first-admin <email>` | makes the address an admin while nobody is one, adding the user or changing their role; with an admin there already it changes nothing, and says so without naming anyone. `stack user:first-admin --check` changes nothing: the last line it prints is `yes` or `no`, whether there is an admin |
| `stack user:role <email> <admin\|user> [--preview]` | changes a user's role through the app's auth object; never leaves the app without an admin |
| `stack user:remove <email> [--preview]` | removes a user through the app's auth object, with their sessions and linked accounts; refuses the last admin, and an email no user has is an error. A row of the app's own tables that references the user goes as its foreign key's `on delete` says; with no `on delete`, the removal fails with the database's error and nothing is removed |

All four work on your Neon dev branch, as `stack with-neon` does, unless `DATABASE_URL` or `ENV_FILE` names another database; the app's `.env` fills in only what is still unset.

`stack doctor` (from [`@wwchen/stack-infra`](../infra)) runs auth's checks too: a warning when `BETTER_AUTH_SECRET` or `GOOGLE_CLIENT_SECRET` is one variable for Production and Preview, and the three below.

## Open sign-up

An invite-only app has a user only because `stack user:create` added them, and an address with no account is mailed nothing. An app opens sign-up with one option in `src/lib/auth.ts`, `signUp`; then anyone gets an account by opening a link mailed to their address, or with "Continue with Google" for an address Google reports verified. A new account's role is `user`; an admin is made with `stack user:create --admin` or `stack user:role`, as in every app. A session then says who someone is and nothing about whether they were invited: what a `user` may see and change is the app's to decide, page by page (`auth.requireAdmin()`, `auth.gate({ admin: true })`, or the owner in the query). A new app gets all of this by answering Copier's `sign_up` question yes; an existing app follows [`docs/upgrading.md`](../../docs/upgrading.md), "0.16".

```ts
export const auth = createAuth({
  provider: betterAuthProvider({
    db,
    tables: { appUser, session, account, verification, assumeEvent, signUpLimit },
    baseURL: env.APP_URL,
    secret: env.BETTER_AUTH_SECRET,
    mailer,
    // Anyone may create an account, by emailed link or with Google.
    signUp: { open: true },
  }),
  config: authConfig,
});
```

`signUp` is `{ open: false }`, which is the same as leaving it out, or `{ open: true, linksPerAddress?, linksPerDay? }`. Open, every request for a link mails the address it names, so anyone could aim the app's mail at any inbox and spend its daily quota. The two caps bound that mail:

- `linksPerAddress`, default 3: how many links one address is mailed within a link's lifetime (`magicLinkTtlSeconds`, 15 minutes by default), whether or not it has an account. An address's window is as long as a link lives and starts at a multiple of that length.
- `linksPerDay`, default 50: how many sign-in links the app mails in a UTC day before it stops mailing addresses with no account. It counts every link, those of members (people with an account) included, so set it below the mail plan's daily quota and raise it with the plan.

Both are positive integers. Anything else throws when the provider is built, and the error names the option: `signUp.linksPerDay must be a positive integer`.

### What the option decides

It decides the four places that make or refuse a user, and none of them reads anything else:

- **The mail step** (`sendMagicLink`), which every request for a link passes through: the sign-in page's action calls it in-process, and Better Auth serves `POST /api/auth/sign-in/magic-link` over HTTP. Closed, it mails only an address with an account and counts nothing. Open, it adds one to the address's count for its window, then one to the day's count whoever the address belongs to, then mails the link. A request over `linksPerAddress` is mailed nothing; past `linksPerDay`, an address with no account is mailed nothing and a member is mailed as before. Every address gets the same answer, whatever its state and whichever cap held its mail back. A count that cannot be written stops the mail, and the request answers `unavailable`; a count stays once it is written, even when the send that follows fails. With sign-up open the mail has one more line: "If you didn't ask for this link, you can ignore this email."
- **The magic-link plugin:** open, opening a link for an address with no account creates the user, with the email marked verified, the role `user` and the part of the address before the `@` as their name, and signs them in. Nothing is created when the link is asked for, so an address nobody proves never becomes a row.
- **Google:** open and configured, a first "Continue with Google" for an address with no account creates the user, as a `user`, with Google's name. A member's first Google sign-in attaches to their account only when Google reports the address verified, in either mode. Google sends no mail, so nothing is counted.
- **The last check** (`user.validateUserInfo`), which runs whenever Better Auth would create a user, whatever route got there: closed, it refuses every one (`signup_disabled`). Open, it lets an opened link through, and Google only for an address Google reports verified; an unverified one is refused with `email_not_verified`, so the page can say why. Every other way to create a user stays refused: signing in without mail reaches existing users only, and passwords never sign anyone up.

Open, it also bounds what a signed-in person stores in their own row through `POST /api/auth/update-user`: a name is trimmed and cut to 100 characters, as when the user is created, and one that is not a string is refused with 400; an image that is not a string of at most 2,048 characters is stored as null.

### The table

The counts are kept in `sign_up_limit`, which `authTables()` returns as `signUpLimit`: `key` (`address:<hmac>` or `day`), `window_start` (the start of the address's window, or of the UTC day) and `count`, with `(key, window_start)` as its primary key. `<hmac>` is the HMAC-SHA-256, in hex, of the normalised address under the provider's `secret`, so the table holds no address. Adding to a count is one statement that inserts the row or increments it, so requests arriving together cannot both slip under a cap. The first request of a day deletes the rows of windows that began more than two days before, or more than an address window and a day before when that is longer, so no window still running is deleted.

An app has the table by exporting it from its schema (`export const { appUser, session, account, verification, assumeEvent, signUpLimit } = authTables()` in `src/db/schema.ts`), passing it in `tables`, and committing the migration `pnpm db:generate add_sign_up_limit` makes. drizzle-kit generates only what the schema exports, so an invite-only app, which does not name it, has no such table. With `open: true`, or a `signUp` chosen at run time (typed `SignUp`), the options' type requires `tables.signUpLimit`, and a provider built open without it throws.

### `auth.signUp`

`auth.signUp.open` is whether the provider's sign-up is open. `await auth.signUp.paused()` is whether the day's count has reached `linksPerDay`, so that an address with no account gets no link until the next UTC day; it is false with sign-up closed, and a failed read is logged and answers false, so the sign-in page still renders. The template's sign-in page words itself from these, with no template condition: with sign-up open it says "New here? Enter your email and we'll set up your account." under its heading, and after a request for a link (`sent=1` in its URL) while sign-up is paused it shows "New accounts by email are paused until tomorrow. If you already have an account, sign in as usual." above the form. `paused()` is a query, so the page asks it only then: a visit that asked for nothing reads no database. The request that brings the day's count to the cap writes one warning to the server's log, at the default cap: `Sign-up: the day's cap of 50 sign-in links is reached; addresses with no account get no link until the next UTC day.`

### What the caps leave open

- Someone can use up the day's count, with made-up addresses or with members' addresses, and no new person can then join by email until the next UTC day. Members still get their links, and Google still creates accounts.
- The day's cap never holds back a member's link, so members' links can take the app's mail past `linksPerDay`. One address is mailed at most `linksPerAddress` links a window (288 a day at the defaults), which is more than a small mail plan's daily quota from one account; the owner removes an account that does it with `stack user:remove`.
- A link outlives the window that counted it, so a stranger who asks for a member's links first cannot leave the member without one that works. What `linksPerAddress` does hold back is a person's own next request after they have opened that many links in one window, until the window turns. Around the turn of a window an address can be mailed twice the cap within moments.
- While sign-up is paused, a request for an address with no account answers sooner than a member's, which waits on the mail provider. Every request to an invite-only app differs the same way.
- While the mail provider is failing, an address uses up its window's links on sends that never arrive, and waits for the next window after the provider is back.
- Nothing is keyed on a client address, and Better Auth's own `rateLimit` stays off. An app that needs more puts its platform's firewall in front of the sign-in page and `/api/auth`.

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
- `impersonate[env]`: `false` (off), `"see"` (looks only) or `"act"` (does what the person can do). `"see"` lets every admin read whatever a person's pages show, and `"act"` lets every admin write in anyone's name: `assume_event` records who acted as whom and when, not what they did.
- `signInWithoutMail`: `preview` is `false`, `"secret"` or `true`; `development` is `true` or `false`. With `"secret"`, whoever holds `PREVIEW_SIGN_IN_SECRET` signs in to a preview as any user there, an admin included; with `true`, whoever reaches the preview does. It has no `production` key: the type does not accept one, and a `production` key stops every `stack` command with a message saying so.
- An unknown key or an unsupported value stops every `stack` command and names the key.

`stack sync` writes the resolved settings, defaults included, to `authConfig` in `src/stack/settings.ts`, so the running app reads them without loading `stack.config.ts`; `src/lib/auth.ts` passes them to `createAuth({ config: authConfig })`. Change `stack.config.ts`, run `stack sync`, deploy. A session that is acting in a mode the settings no longer allow is treated as not acting at its next request.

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

`stack sync` writes the actions `impersonate`, `viewAsUser` and `stopActing` in `src/app/(auth)/actions.ts`, and three components. There is no HTTP route for starting to act: the actions, through `auth.assume.impersonate(email)`, `auth.assume.viewAsUser()` and `auth.assume.stop()`, are the only door. `stop` works for any signed-in user, in every environment and configuration.

| Component | Where | Shows |
| --- | --- | --- |
| `AssumeBanner` | in the `(app)` layout, above the header | whenever `session.acting` is set: `Impersonating <email> (see only)`, `Impersonating <email>` or `Viewing as a user`, with a `Back to me` button |
| `AssumePicker` | in the `(app)` layout's header | to an admin, where the settings allow it: an email to impersonate and a switch to view as a user |
| `SignInWithoutMail` | on the sign-in page | where signing in without mail is allowed: an email and, on a preview that needs it, the secret |

The template places all three. An existing app places them by hand: [`docs/upgrading.md`](../../docs/upgrading.md), "0.14".

### Signing in without mail

It is the magic-link flow with the link handed back instead of mailed, so everything a magic link refuses, this refuses: it signs in as an existing user by email and never creates one, even in an app that opens sign-up. `auth.withoutMail()` says how it is available here: `false`, `"open"` or `"secret"`; `auth.signInWithoutMail({ email, next?, secret?, clientAddress? })` returns the link as `redirect`, or `unavailable` where it is not allowed, or `refused` for an unknown email or a missing or wrong secret.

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
