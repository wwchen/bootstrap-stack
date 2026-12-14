# Assume roles: view as a user, impersonate someone, sign in without mail

Date: 2026-12-14 · Status: approved

The roadmap's last item, "assume-roles for lower environments", grown into an admin tool for every environment. It lives in `@wwchen/stack-auth`.

## Intent

An app's admin needs to see the app the way other people see it, and a developer or a test needs to get into a lower environment without a mail round-trip. Today the only ways are a real account per role (`stack user:create --preview`, a magic link each time) and changing the stored role (`stack user:role`), which is slow, mails someone, and on production changes real data.

Three abilities, each set per environment by the app:

- **View as a user:** an admin sees the app as a plain user, and switches back.
- **Impersonate someone:** an admin becomes another person for a while, to see what they see, and, where the app allows it, to do what they can do.
- **Sign in without mail:** in a lower environment, sign in as any existing user with no magic link: a developer, or an e2e test.

## Goals

- All three are configuration: per environment (production, preview, development), in the app's `stack.config.ts`, beside sign-in's settings, with defaults an app that says nothing gets.
- View as a user and impersonation work in production too, for admins only.
- In production, impersonation defaults to seeing only: no write goes through in the other person's name.
- Whoever is acting always knows it: a banner with who they are impersonating (or that they view as a user) and a way back. "Acting" below covers both impersonating and viewing as a user.
- Every start of impersonation, viewing as a user and signing in without mail is recorded (who, as whom, when, where), in the database.
- `stack doctor` checks that Vercel matches the configuration.

## Non-goals

- New roles. There are still two, `admin` and `user`.
- Changing anyone's stored role. `stack user:role` stays the only way, with its "never leave the app without an admin" guard.
- Creating users. Signing in without mail only reaches users that exist; sign-in still never creates one.
- A user list or admin console beyond the picker this needs.
- Stamping each write with "an admin did this while impersonating" (rejected: it needs a hook into every write path the app has).

## Anti-goals

- **Signing in without mail in production, by any configuration.** The type does not accept it, and the runtime refuses it whatever the configuration says. This is a hard rule.
- Acting that can outlive or drift from the session it belongs to.
- Acting that the actor can forget: no acting state without the banner able to show it.
- A non-admin starting or keeping any of it. The check is always the real user's stored role, never the assumed one.
- A new HTTP door around sign-in for any of this, beyond the one mail-free sign-in route below, which refuses in production.
- Better Auth's admin plugin: its ban, list, delete and set-role endpoints would be served over HTTP, and its role setting goes around `user:role`'s guard.

## Approaches

1. **Better Auth's admin plugin** (dropped): impersonation built in, but it brings HTTP endpoints for banning, listing, deleting users and setting roles, which sign-in deliberately does not serve (as with the password routes); disabling most of it costs more than using it.
2. **The acting state on the session, owned by sign-in** (chosen): the session row says who its user is impersonating and whether they view as a user. The state ends with the session, and `getSession()` returns the effective person, so pages and gates need no change. One additive schema change.
3. **A signed cookie over the session**: no schema change, but a second piece of state to keep in step with the session (sign-out must clear it).

The owner picked 2: the state cannot outlive or drift from the session, it fits how sign-in already owns its tables, and the schema change is additive.

## Configuration

In `stack.config.ts`, inside `authSettings`:

```ts
authSettings({
  auth: () => import("./src/lib/auth.ts").then((m) => m.auth),
  publicPaths: [...],
  assume: {
    viewAsUser: { production: true, preview: true, development: true },
    impersonate: { production: "see", preview: "act", development: "act" },
    signInWithoutMail: { preview: "secret", development: true },
  },
})
```

- `viewAsUser[env]`: `boolean`.
- `impersonate[env]`: `false | "see" | "act"`: off, see only, or do what the person can do.
- `signInWithoutMail`: `preview: false | "secret" | true`, `development: boolean`. It has no `production` key: the type cannot express it.
- The values shown are the defaults, per key and per environment: an app that leaves out `assume`, a key, or an environment gets them.
- `preview: true` (no secret) is allowed but only as safe as the preview's Vercel Deployment Protection, and `stack doctor` warns about it.

The environment is new: the stack today tells production from `NODE_ENV` alone, and previews run with `NODE_ENV=production` too. Sign-in decides it, failing safe:

- production: `VERCEL_ENV` is `production`, or `VERCEL_ENV` is unset and `NODE_ENV` is `production` (a production build off Vercel, such as `next start` or a production build in CI, counts as production);
- preview: `VERCEL_ENV` is `preview`;
- development: anything else (`next dev`, tests, `vercel dev`).

The hard rule reads the same decision, so nothing that may be production can sign in without mail. It also reads the database: mail-free sign-in is refused, in any environment, when the database is production's endpoint (`PRODUCTION_DATABASE_HOST`, judged as `@wwchen/stack-db`'s guard judges it) or when it cannot be told (a remote database with `PRODUCTION_DATABASE_HOST` unset). A developer may point local tooling at production on purpose (`ALLOW_REMOTE_DATABASE=1`, `ENV_FILE=…`); that must never turn into signing in as production's users from a laptop. Only a loopback database (the tests' PGlite, a local Postgres) or a known non-production endpoint passes. (Call: the stack is Vercel-only, but a wrong guess here hands out admin sign-in, so unknown counts as production.)

`stack sync` writes the resolved configuration into a sign-in-owned file, as it writes `publicPaths` into `src/proxy.ts`, so the running app reads it without loading `stack.config.ts`. `createAuth` takes it as a required option, `assume`, which the app's `src/lib/auth.ts` imports from that file: required, so an app whose auth object does not pass it fails typecheck instead of silently running the defaults while `stack.config.ts` says otherwise. (Call.)

## Behaviour

### The session

The session table gains two columns, both additive:

- `impersonating_user_id`: nullable, references the user table, `on delete set null` (a deleted target ends the impersonation);
- `view_as_user`: boolean, not null, default false.

At most one is in effect: starting one ends the other.

Both columns are declared to Better Auth as session fields it never takes from a caller (`input: false`), as `role` already is on the user, so `getSession()` gets them in the read it already makes: a session that is not acting costs no extra query, and one that is costs one, for the target user and the real user's current role. (Call; this replaces "not declared to Better Auth".)

`getSession()` returns the effective session:

- impersonating: `user` is that person, with their role;
- viewing as a user: `user` is the admin, with role `user`;
- in both, `session.acting` holds the real user, who is impersonated if anyone, and the mode (`"view_as_user"`, or the impersonation's `"see"` or `"act"` from the configuration for this environment, read at each request, not stored), so the banner, a write check or the app can tell.

`requireAdmin()` and `gate({ admin: true })` judge the effective role, so an admin viewing as a user, or impersonating one, is a user to the app's admin pages. The controls to stop acting judge the real role.

The real user's role is read at each request, never remembered from the start: an admin demoted by `stack user:role` while acting stops acting at their next request.

### Starting and stopping

- Start impersonating: the real user is an admin, `impersonate[env]` is not false, the target exists and is not the admin themselves. Start view-as-user: the real user is an admin and `viewAsUser[env]` is true.
- No nesting: starting while acting replaces the current state.
- Stop ("back to me") always works, in every environment and configuration, for the session's real user.
- Reached in-process through the auth object (`auth.assume.impersonate`, `auth.assume.viewAsUser`, `auth.assume.stop`; final names the builder's), from sign-in-owned server actions that `stack sync` writes, like the sign-in actions. No HTTP route.
- Signing out ends the session, and the acting with it.
- If the configuration changes so a mode is no longer allowed in this environment, a session still acting in it is treated as not acting (the real user) at the next request, and the banner is gone with it.

### Seeing only

While acting in `"see"`, nothing writes in the other person's name. The check sits in the auth object, not the request hook: `src/proxy.ts` has no database by design and stays that way. (Call.)

- Server actions and bodies: `getSession()` and `requireSession()` called during a request that may write (one with Next's `next-action` header, or one with a body: a non-empty `content-type`, which covers a form post — Next runs one as an action with no header before the page's JavaScript loads — and a route handler's JSON post, a `content-length` other than 0, or a `transfer-encoding`) from a session acting in `"see"` throw a read-only error, so a write that reads its session (every write a signed-in person makes does, to know whose data it is) stops before it is made. A page render, an RSC fetch and a GET carry none of these. Sign-in's own actions (stop acting, start impersonating someone else or viewing as a user, sign out) read the real session through the auth object's internals, so they always work.
- API routes: `gate()` refuses any method but GET and HEAD from a session acting in `"see"`. The core grows for it, additively: `Gate` receives the request's method, `GateResult` gains `status: 403`, and `apiHandler` answers it `403 { error: { code: "read_only" } }`. `apiHandler`'s "never a 403" stays true for everything else: a 403 is only ever "you are acting and may only look", said to an admin who knows it. (Call: reusing 401 or 404 would read as signed out or as a missing route, which misleads the admin.)
- An app's own route handler that writes on a GET, or skips `gate()` and writes on a body-less request (headers carry no method, so a plain `DELETE` reads the session without a throw), is not covered; sign-in's agent rules say so and tell apps to check `session.acting`.
- A server action that only reads also throws if it reads the session: in `"see"`, an app's actions are off, reads included. Pages, GET routes and links are the way to look around. (Accepted cost.)

### Better Auth's own routes while acting

`auth.handler` serves Better Auth's routes under `/api/auth`, and those act on Better Auth's session, which is the real admin's: an "update my name" while impersonating would change the admin, not the person on screen. While a session is acting, in any mode, the handler answers 404 to every Better Auth route but reading the session and signing out. (Call.)

### Your own account while acting

In any acting mode, the actor's own-account actions (`password.has`, `password.set`, and any later one of that kind) answer `unavailable`: in `"act"` the session shows the other person while Better Auth's session is the admin's, so either answer would mix the two. The banner's "back to me" is the way to them. (Call.)

### Connected accounts while acting

Connecting an account is refused in every acting mode, `"act"` too: the token would be the admin's own third-party account, stored under the other person. `@wwchen/stack-connections` keeps taking user ids and gains no dependency on sign-in; the check is in the app's connect routes, which already read the session: the template's start and callback routes refuse while `session.acting` is set (start redirects to `next` with `result=acting`, a new `ConnectResult`). Those routes are the app's own files, written once, so an existing app adds the check by hand, listed in `docs/upgrading.md`. (Call.)

### Sign in without mail

- Allowed only when `signInWithoutMail[env]` allows it, and never when `VERCEL_ENV` is `production`, whatever the configuration.
- On a preview with `"secret"`, the request must carry `PREVIEW_SIGN_IN_SECRET`, a new optional variable in sign-in's env fragment, compared in constant time. Development needs none.
- It signs in as an existing user by email. It never creates one; an unknown email is refused.
- It is the magic-link flow with the link handed back instead of mailed: the provider asks Better Auth for a magic link for the email, keeps the link its mailer would have sent, and the request is redirected to it. No new way to make a session, and everything a magic link refuses, this refuses. (Call: making a session directly needs Better Auth internals the stack does not reach.)
- `PREVIEW_SIGN_IN_SECRET` is at least 32 characters, so it cannot be guessed: the stack has no rate limiter (Better Auth's is off, and sign-in keeps none of its own). (Call.)
- Reached two ways: a form on the sign-in page, shown only where it is allowed (an email, and on a preview the secret); and one route for tests and scripts, `POST` with the email and the secret in a header, which answers 404 wherever it is not allowed, so it does not announce itself.

### The banner and the picker

`@wwchen/stack-auth` ships the components: a banner, shown whenever `session.acting` is set, naming who the actor is impersonating (or "viewing as a user") and the mode, with "back to me"; and the admin's picker (a user by email, and a "view as a user" switch), shown only where the configuration allows it. The template's `(app)` layout places both; an existing app places them by hand (`docs/upgrading.md`).

### The record

A new table, `assume_event` (additive): who (the real user's id and email; for mail-free sign-in, nobody, with the client address instead), as whom (target id and email, null for view-as-user), the kind (`impersonate`, `view_as_user`, `sign_in_without_mail`), the mode, the environment, started and ended times. Emails are copied so the record survives a deleted user. Stopping, signing out, and an expired session end the row where they can; a row with no end means the session ended without one.

### `stack doctor`

- Error: `PREVIEW_SIGN_IN_SECRET` targets Production.
- Error: `signInWithoutMail.preview` is `"secret"` and no `PREVIEW_SIGN_IN_SECRET` targets Preview.
- Warning: `signInWithoutMail.preview` is `true`, so anyone who reaches a preview signs in as anyone.

## Constraints

- Schema changes follow the schema-change process: additive only, generated into each app's migration history on upgrade.
- The core knows nothing of sign-in. Its only change is the additive gate change above (the method in, `403 read_only` out).
- `src/proxy.ts` stays free of the database and of Better Auth.
- The stack reaches Better Auth only through `createAuth`. The acting columns are declared to Better Auth as fields it never takes from a caller; only the stack writes them.
- `tables.ts` and `better-auth/index.ts` both say no app column is added to Better Auth's tables. These are sign-in's own columns, not the app's, and both comments change to say so.

## Upgrade

The configuration's defaults reach an existing app without anyone choosing them, but some parts live in files Copier writes once and never updates. The upgrade package gets a step for this release, as earlier releases did (call):

- `src/db/schema.ts`: the codemod adds `assumeEvent` to the names it takes from `authTables()`, since the schema-change process needs a new table exported from the app's schema before `stack db:upgrade` (Copier's task) can generate it; the session columns need nothing, the session table is already exported.
- `src/lib/auth.ts`: the codemod passes the configuration `stack sync` writes to `createAuth` as `assume`. Where it cannot, it says so (`<file>:<line>: …`), and typecheck fails until it is done.
- `stack sync` rewrites sign-in's owned files (its actions, and the file holding the resolved configuration).
- By hand, listed in `docs/upgrading.md`: placing the banner and picker in the app's layout, the mail-free form on the sign-in page (scaffold-once), and the acting check in the connect routes. Until the picker is placed, no one can start acting: its actions are its only door. Until the form is placed, mail-free sign-in is reached only through its route.

## Left to the builder

- Names of the in-process functions, actions, the route path and the components.
- Where `stack sync` writes the resolved configuration.
- How the core's `Gate` learns the method.
- The banner's and picker's look, within the app's design system (`@wwchen/stack-fe` where the app has it; plain markup otherwise).
