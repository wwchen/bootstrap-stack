# bootstrap-stack — design

Date: 2026-12-01 · Status: approved by Will (2026-12-01), including deferring the Neon Auth adapter

## Intent and why

Will runs several small web apps on the same kind of stack: **Next.js on Vercel, Neon Postgres,
sign-in, email via Resend, and the lew-ds design system**. Today each app solved those pieces on
its own — cc-rewards-tracker (most complete), roadtrip (`apps/web`), and ifttt (plain Vercel
Functions, built in a recent session) — so fixes and hard-won lessons don't travel between them.

`bootstrap-stack` is the shared foundation: start new apps from it, **and move cc-rewards-tracker
and ifttt onto it**, then keep all of them current as the foundation improves. Keeping projects in
sync over years is the point; a one-time starter that drifts is a failure.

## Goals

1. One published package, `@wwchen/stack` (see "Package shape"), that carries everything that is the same in every
   app: env validation, database client and safety rails, Neon branch tooling and build-time
   migrations, pluggable auth, Resend mail, cron/health/API route helpers, security headers, the
   lew-ds wiring, and shared tool configs and CI.
2. A **Copier** template that scaffolds a new app wired to that package, and later merges template
   improvements into existing apps (`copier update`).
3. Updates reach every app as reviewable PRs: package bumps via Renovate/Dependabot, template
   changes via a scheduled `copier update` workflow.
4. Auth is **pluggable**: app code talks to a provider interface, never to Better Auth or Neon
   directly. v1 ships one adapter, self-hosted Better Auth; a Neon Managed Better Auth adapter can
   be added later without changing app code (see "Auth backend").
5. cc-rewards-tracker and ifttt can both move onto it (separate follow-up projects, below).

## Non-goals

- Roadtrip's Kotlin backend, docker/home-server deploy, PostGIS, the Vite SPA. Roadtrip may adopt
  pieces later but is not a target of this project.
- A framework that hides Next.js. Apps still write normal App Router code.
- Multi-tenant orgs, billing/payments, i18n.
- Separate read-only/writer database roles (roadtrip's pattern) — noted as a possible later module.
- Migrating cc or ifttt *within this project* (they are projects 2 and 3).

## Anti-goals (would make this a failure even if it works)

- Projects silently drifting from the stack, or updates that can only be applied by hand.
- Shared code that apps must fork to customise. Customisation goes through options and config,
  not edits to package code.
- Auth that leaks vendor ids/types into app tables, making a provider switch a data migration.
- Secrets in the repo, in the published package, or required at `npm install` time.
- Weakening any security property the source apps already have (see "Security rules").

## Constraints

- **Public npm** (Will's decision), same as lew-ds. No private registry or install-time token.
- Free plans: Vercel Hobby (daily cron only; functions 60s), Neon free (scale-to-zero, ~0.25 CU),
  Resend free. Frequent schedules come from an external monitor (UptimeRobot), as in ifttt.
- **Free-plan limits are shared across apps**: every app on Will's Vercel account draws on the same
  Hobby allowances, and Resend's free plan allows few sending domains, so all apps send from one
  verified domain. The runbook keeps a running budget per app.
- Versions (from cc-rewards-tracker, the working reference): Node 24, pnpm 12.14, Next 16.4,
  React 19.3, TypeScript 6, Tailwind 4.3, Better Auth 1.7.29, drizzle-orm 0.45, pg 8.23, zod 4,
  Vitest 5, Playwright 1.64, Storybook 10, Biome 2.5, `@lew-ds/lds` 1.2.0 /
  `@lew-ds/lds-react` 2.0.0 / `@lew-ds/open-icons` 1.1.0 (exact pins).
  *Changed during build (ruling R25, security):* the first scan found a critical Better Auth
  advisory (GHSA-965c-763c-88jm, an OAuth state usable as a magic link) in 1.7.6 and moderate Next
  advisories in 16.4.2, so the pins are Better Auth 1.7.29, Next 16.4.6 and `@vercel/functions`
  3.12.0 (3.9.10 pulled zod 4.1.11, a high advisory). Magic links issued before the upgrade is
  deployed are refused afterwards (at most 15 minutes); see `docs/runbook.md`.
- Next 16 specifics: `src/proxy.ts` (not middleware); the Next agent-rules block in `AGENTS.md`.
- **Everyone signs in by email** (magic link, optionally Google) — Will's decision, ifttt included.
  Provider accounts an app needs for its own work (ifttt's Foursquare) are *connected* after
  sign-in through the package's own `/connections` module, **not** Better Auth. Verified in Better
  Auth 1.7.6 source: its generic OAuth plugin registers every provider as a sign-in provider
  (`signIn.social`), its account linking requires the provider's email to match the user's unless
  `allowDifferentEmails` is turned on for all providers, and it encrypts tokens with its own secret.
  Using it for connections would make Foursquare a sign-in path and loosen Google linking.
- Neon Managed Better Auth supports only Google, GitHub, Vercel, Microsoft, Apple, Discord as OAuth
  providers (Neon CLI docs, 2026-11-26), can't restrict sign-ups, and its Google provider always
  creates users. cc adopted and reversed it the same day (cc
  `docs/superpowers/specs/2026-10-21-self-hosted-auth-and-users-design.md`).

## Approaches considered

### Keeping apps in sync (decided: C for code, B for the thin per-repo files)

| | How it works | Trade-off |
|---|---|---|
| A. Copy once (GitHub template / degit) | Each app is a fork of a snapshot | Drifts within weeks; the current situation. Rejected. |
| B. Updatable template (Copier) | Apps record template version + answers; `copier update` 3-way-merges template changes | Works for files every repo must contain; merges get painful on heavily edited files |
| C. Shared versioned package(s) on npm | Common code imported; updates are version bumps with changelogs | Can't cover files that must live in each repo |

Chosen: **C + B**. Logic lives in the package; Copier owns only the thin files a repo must hold
(and the scaffolding of a new app). Will chose public npm.

### Auth backend (decided: pluggable interface; self-hosted Better Auth adapter in v1)

Self-hosted Better Auth (cc) vs Neon Managed Better Auth (roadtrip). Both are Better Auth; Will
asked for a provider-style interface. On Neon Auth, invite-only could only be enforced in the app's
own table (strangers still get Neon accounts), which falls short of the security rules, and no
planned app uses it. So v1 ships the interface with the self-hosted adapter only; a Neon adapter is
added when an app wants it, with its weaker guarantees documented. *(Claude's recommendation;
pending Will's confirmation at approval.)*

### ifttt platform (decided: move to Next.js)

Keeping ifttt as plain Vercel Functions with lew-ds's vanilla core was considered; rejected because
it forces the stack to support two app shapes (auth forms, cookies and proxy are Next-specific) and
ifttt's growing UI (admin table, per-person pages) wants lew-ds React components.

## Package shape — *Claude's call*

**One package, `@wwchen/stack`, with subpath exports**, plus configs and a CLI bin. One version
for everything keeps releases and upgrade PRs simple. Dependency policy:
- **Pinned dependencies** (exact): libraries only the package talks to, whose versions must match
  the table definitions it ships — `better-auth`, `pg`.
- **Peer dependencies** (exact, kept in step by the template and Renovate): libraries the app also
  uses directly, where two copies would break types or rendering — `next`, `react`, `react-dom`,
  `drizzle-orm`, `@lew-ds/*`.
- **Optional peers**: test and tooling libraries — `@electric-sql/pglite`, `@playwright/test`,
  Storybook.

| Subpath | Contents (source) |
|---|---|
| `/env` | zod env builder: blank-as-absent, production-required checked on raw `process.env`, skip during `phase-production-build`, all-or-none groups, `*_FILE` secrets, `ConfigError` (cc `env.ts`, roadtrip `config.ts`); zero-dep `.env` loader for scripts (cc `load-env.ts`) |
| `/db` | `createDb()` = `pg` Pool on the pooled URL + `attachDatabasePool` + error listener + Drizzle; production-target guard (`db-target.ts`); retrying pool for PGlite; migration-status check for `/api/health` (cc) |
| `/db/testing` | per-test-file PGlite or throwaway Postgres DB, `isolate-database` setup (cc tests/helpers) |
| `/auth` | `createAuth({ provider })`, `AuthProvider` interface, `requireSession` / `requireAdmin` (404 for non-admins), sign-in functions (plain async functions; the app's thin `actions.ts` marks them `"use server"`), `safeNext`, sign-in rate-limit budgets |
| `/auth/better-auth` | self-hosted adapter: magic link (anti-enumeration, hashed tokens, invite-only), optional Google (never creates users; generic OAuth plugin **not** enabled), admin user management (add/remove/role, last-admin guards), and the Drizzle tables for Better Auth's `app_user` (its user model, renamed), `session`, `account`, `verification` (cc auth files, extended) |
| `/connections` | connected accounts for an app's own work (ifttt's Foursquare): OAuth flow with a signed, single-use `state` bound to the browser that started it; `connection` table (user, provider, subject, AES-256-GCM token with `TOKEN_ENCRYPTION_KEY`); `connect` / `token` / `disconnect`; provider definitions (Foursquare first). Never signs anyone in or creates a user (ifttt's reviewed flow) |
| `/mail` | Resend via `fetch` (no SDK), redacted refusals, dev/test sink file, e2e magic-link reader (cc `mail.ts`, e2e support) |
| `/next` | `withStack()` for `next.config` (security headers, prod-only CSP with documented `unsafe-inline` reasons, `outputFileTracingIncludes`), API handler wrapper (session/admin/error envelope, JSON-only mutations, same-origin check), `cronRoute()` (bearer `CRON_SECRET`, `timingSafeEqual`, refuses when unset), `healthRoute()` (DB-free by default; bearer-protected DB probe), client-IP from `X-Forwarded-For` hops, observability (JSON logs with redaction, optional Sentry) |
| `/ui` | lew-ds wiring: `NextLink`-wrapped `Button/IconButton/Link/Row` + re-exports, theme cookie read/write (`theme-product mode-*`), `IconSprite` helper, icon-usage test helper (cc `ui/lds.tsx`, `lds-theme.ts`, `lds-icons.test.ts`); CSS partials `@wwchen/stack/ui/globals.css` (layer order + Tailwind `@theme inline` → LDS roles) and `app.css` (Inter wiring, iOS 16px fields) |
| configs | `tsconfig/next.json`, `biome.json`, `vitest` preset, Playwright preset, Storybook preview helpers — consumed via `extends` |
| CLI `stack` | `stack neon dev-setup` / `stack with-neon <cmd>` (per-developer Neon branch, injects `DATABASE_URL*`, refuses production) and `stack vercel-build` (migrate preview branch or production with the production-endpoint backstop, then `next build`) (cc scripts) |

Package code is TypeScript compiled to `dist/` with types; it never reads `process.env` except
through `/env` (roadtrip rule). Two Next.js-in-a-package rules:
- **No `"use server"` modules in the package.** It exports plain async functions; the app's
  stack-owned `actions.ts` marks the wrappers `"use server"`. (Server actions shipped from
  `node_modules` are unverified; the example app is where the builder may test relaxing this.)
- **Package UI uses only lew-ds classes, never Tailwind utilities**, because Tailwind 4 doesn't
  scan `node_modules`.

## Auth design

```ts
const auth = createAuth({
  provider: betterAuth({
    db,
    magicLink: { send: mail.send },
    google?: { clientId, clientSecret },          // sign-in for existing users only
  }),
});

interface AuthProvider {
  handler(req: Request): Promise<Response>;              // app/api/auth/[...all]/route.ts
  getSession(headers: Headers): Promise<Session | null>; // Session.user is an app_user row
  signIn: { magicLink(email, next): Promise<AuthResult>; oauth(providerId, next): Promise<AuthResult> };
  signOut(headers: Headers): Promise<void>;
  proxy?(req: Request): Promise<Response | null>;        // for adapters that need a verifier step
  users: { add(email, role); remove(userId); setRole(userId, role) }; // invite-only admin
}

// Separate from sign-in (ifttt):
const connections = createConnections({
  db,
  providers: [foursquare({ clientId, clientSecret })],
});
// connections.start(userId, 'foursquare', next) → redirect; callback route stores the token
// connections.token(userId, 'foursquare') → string | null; connections.disconnect(...)
```

- **One user table.** Better Auth's user model *is* `app_user` (renamed via Better Auth's model
  options; `role` and app fields as additional fields; ids are app-generated uuids). There is no
  second identity table to keep in sync, so removing a person can't leave a sign-in-able account
  behind. App tables reference `app_user.id`. The table name is configurable, so cc can keep its
  existing `user` table.
- **Pluggability lives in code, not data:** apps only use `createAuth`'s result. A future adapter
  (e.g. Neon Managed Better Auth) brings its own mapping to `app_user` (likely a
  `user_identity(provider, subject)` table, re-linked by verified email) when it's built.
- **Every user has an email** (required, unique, lower-cased).
- **Invite-only:** sign-in never creates users. An admin adds a person by email (`auth.users.add`
  from a dashboard, or `stack user:create`); they then sign in with a magic link or Google.
  Removing a person deletes their user, sessions, accounts and connections in one transaction.
- **Connected accounts** (ifttt's Foursquare) use `/connections`, not Better Auth: a signed-in
  person connects the provider; the token is encrypted at rest and read server-side. A connection
  never signs anyone in and never creates a user.
- `AuthResult = { ok: true } | { ok: false, code }` with normalised codes (roadtrip).
- `src/proxy.ts` only checks for a session cookie and builds `?next=`; real enforcement is
  `requireSession()` in the `(app)` layout. `/api` is excluded from the proxy matcher so APIs
  return a 401 JSON envelope.

## Security rules (carried from the source apps; the package enforces them by default)

1. **Separate keys:** `CRON_SECRET` can only trigger scheduled jobs (counts-only responses);
   admin/data access never accepts it (ifttt fix #1).
2. No free text from URLs is ever rendered; redirects carry short codes (ifttt fix #2).
3. Sign-in links are single-use and expire; OAuth `state` is signed and bound to the browser that
   started the flow (ifttt fixes #3 and the sign-in CSRF guard).
4. Sessions: HttpOnly, Secure (when https), SameSite=Lax; mutations require JSON + same-origin.
5. Anti-enumeration on magic links; hashed tokens; sign-in rate limits.
6. Local tooling refuses the production database unless explicitly opted in.
7. Connected-account tokens encrypted at rest by `/connections` (AES-256-GCM,
   `TOKEN_ENCRYPTION_KEY`); Better Auth never stores third-party API tokens.
8. Alerting returns 500 only for *new* failures (first 24h of a streak) so one broken user doesn't
   mask the next (ifttt fix #4) — exposed as a helper for multi-user jobs.
9. **Other people's data stays out of dev and previews** (see "Database and environments").

## Database and environments — *mostly Claude's calls, from cc*

- Neon project per app. **Dev and preview branches are cut from a `seed` branch, never from
  production**: `seed` holds fake users and fixture data (the app's `db/seed.ts`, run by
  `stack neon seed`), so friends' location history, emails and tokens never reach a laptop or a
  preview. Per-developer branch `dev/<os-user>` via `stack with-neon`.
  *Changed during build (ruling R23):* `stack neon seed` builds the new seed as `seed-next`, cleans,
  migrates and seeds it, and only then swaps it in for `seed`; any failure deletes `seed-next`, so a
  half-built branch never holds production data under the name everything is cut from. A `seed` with
  child branches is refused up front, listing them (Neon cannot delete a parent); the command never
  deletes dev or preview branches.
  *Changed during build (ruling R28):* however `seed-next` was created (schema-only or a full copy),
  every non-system schema on it is dropped (`public`, drizzle's journal, `neon_auth`; Postgres's own
  and the Data API's `auth`/`pgrst` stay), `public` is recreated and the migrations run from
  nothing, so `seed` is exactly the migrations plus `db/seed.ts`.
- Previews get one branch each, parented on `seed`. If the Neon↔Vercel integration can't use a
  non-default parent, `stack vercel-build` creates/reset the preview branch from `seed` itself via
  the Neon API (builder verifies which).
  *Changed during build (Task 11 decision):* a build step cannot change the `DATABASE_URL` a preview
  deployment uses at runtime, so v1 has **one shared `preview` branch** cut from `seed`, whose URL
  is a Preview-scoped Vercel variable. `stack vercel-build` migrates it; `stack neon reset-preview`
  re-cuts it from `seed`. Per-PR preview branches are a later improvement (`docs/runbook.md`).
- **Previews get their own secrets**: their own `TOKEN_ENCRYPTION_KEY`, no production third-party
  keys (Google service account, provider OAuth secrets), and Deployment Protection on. A preview
  can never write to real people's calendars or decrypt production tokens.
- `stack vercel-build` migrates the right branch at build time; migrations never run at boot;
  expand-then-contract.
- Tests: PGlite in-process by default; CI also runs integration tests on a real Postgres service.
- `/api/health` never wakes the DB unless called with the health token.

## Email

Resend through one `fetch`; dev/test write links to a sink file that the e2e helper reads.
`EMAIL_FROM` must be on a Resend-verified domain (cc lesson); all apps share one sending domain.

## Copier template

- Lives in `template/` in this repo. Questions: app name, Google sign-in (y/n), connected-account
  stub (y/n), Storybook (y/n), cron route (y/n). (An auth-provider question is added when a second
  adapter exists.)
- Every templated file is in exactly one of three classes, so `copier update` never fights an
  app's own edits:
  - **Stack-owned** (rewritten on update; apps don't edit them): `next.config.ts` (just
    `withStack(appConfig)` importing the app-owned `next.config.app.ts`), `src/proxy.ts`,
    `src/app/api/auth/[...all]/route.ts`, `src/app/(auth)/actions.ts` (thin `"use server"`
    wrappers), `.github/workflows/*` (calling the reusable workflow),
    `renovate.json`, `copier-update.yml`, `.claude/rules/stack-*.md`.
    *Changed during build (ruling R27):* `vercel.json` is **scaffold-once**, not stack-owned: an
    app's crons are its own schedules, which a rewritten file would erase. The app keeps the
    scaffolded `installCommand` and `buildCommand` (`pnpm exec stack vercel-build`).
  - **Marked blocks** (only the block between `<!-- BEGIN:stack -->` and `<!-- END:stack -->` is
    updated, like Next's own `AGENTS.md` block): `AGENTS.md`, `CLAUDE.md`, `.gitignore`
    (`!.env.example` stays the block's last line), `.env.example`.
  - **Scaffold once** (`_skip_if_exists`; written for new apps, never touched again):
    `src/app/layout.tsx` (renders the package's `<StackRoot>` for theme classes and the icon
    sprite), `src/app/globals.css` (imports the package partials; *changed during build (ruling
    R18):* `@import "@wwchen/stack/ui/globals.css"` first, then `@import "tailwindcss"`, because the
    package's layer order must be declared first and it cannot resolve Tailwind under pnpm),
    `src/lib/{env,auth,db,mail}.ts`, `vercel.json`, `tsconfig.json` (*changed during build (ruling
    R21'):* it declares `paths` itself; `${configDir}` in the shared config does not work under
    Turbopack, so the shared config keeps it for tsc-only consumers),
    `next.config.app.ts`, `src/db/schema.ts`, `db/seed.ts`, the example pages.
- `examples/basic/` is generated from the template and built/tested in this repo's CI, so a
  template that doesn't build can't be released.
- Apps run a weekly `copier update` workflow that opens a PR when the template changed.

## CI and release — *Claude's calls*

- Reusable workflow `.github/workflows/app-ci.yml` (`workflow_call`): install (pnpm via npm, not
  Corepack), lint, build (before typecheck), typecheck, unit tests, Storybook build, and an
  integration job on a Postgres service; single aggregate `ci-passed` check; actions pinned to SHAs.
  **Apps pin it to the exact release tag that matches their package version** (`@v1.4.0`), and
  Renovate bumps the package, its peers and the workflow ref together in one PR, so CI never
  expects a newer template than the app has.
- This repo is **public on GitHub** (Will: public is fine; it's for his own use). That lets apps
  pull template updates and call the shared workflow without credentials, and gives npm provenance.
- Release-please; publish `@wwchen/stack` from GitHub Actions with npm **trusted publishing
  (OIDC)** — no npm token stored. The very first publish is likely manual (`npm publish` while Will
  is logged in to npm) so the trusted publisher can be configured on the package. Semver; every
  breaking change ships migration notes in the changelog.
- **One-time credential (Will):** PRs opened by automation with GitHub's default token don't
  trigger CI, so the weekly template-update and release workflows need a GitHub App (roadtrip's
  self-approve app may be reusable) or a stored token. The template-update workflow requires it
  (`STACK_BOT_TOKEN`; every upgrade changes a workflow file, which the default token cannot push)
  and stops without it; the release workflow falls back to the default token, and its PR then
  needs a manual re-run of CI.

## v1 scope

v1 is what moving cc needs, nothing more: `/env`, `/db` (+ `/db/testing`), `/auth` +
`/auth/better-auth`, `/mail`, `/next` (config, API wrapper, cron and health routes), `/ui`,
tsconfig/Biome/Vitest configs, the CLI (`with-neon`, `dev-setup`, `neon seed`, `vercel-build`,
`user:create`), the reusable CI workflow, the template, `examples/basic`, release automation, docs.

**1.1, with the ifttt move:** `/connections` (+ Foursquare), the new-failures alert helper,
observability/Sentry, Storybook and Playwright presets.

## Rollout (later projects, not designed here)

1. **This project**: build `bootstrap-stack` v1 (package + template + example + CI + docs), mostly
   by extracting cc-rewards-tracker code.
2. **Move cc-rewards-tracker** onto the package (smallest change; proves the extraction).
3. **Move ifttt** to Next.js on the stack, together with stack 1.1: people sign in by email and
   connect Foursquare through `/connections`; the sync engine in `lib/` is ported to TypeScript; its Postgres tables are
   mapped (users keyed by email, Foursquare id becomes the connection's subject); the admin UI is
   rebuilt with lew-ds (the paused admin-UI work lands here).

## Settled after the builder check — *Claude's calls*

- **Package-owned tables (`app_user`, `session`, `account`, `verification`, `connection`) are
  Drizzle table definitions the package exports; each app re-exports them from its own schema**,
  so drizzle-kit generates them into the app's single migration history. The package never runs migrations of
  its own; `stack vercel-build` only applies the app's migrations.
- **Moving cc keeps its existing user table and uuids** (configured table name `user`), so no ids
  or foreign keys change.
- **One repo, one version:** the package, the template and the reusable workflow are released
  together under one release tag (`v1.4.0` etc.); apps pin all three to that same version.
- Health token name `HEALTH_TOKEN`; connection tokens encrypted with AES-256-GCM using
  `TOKEN_ENCRYPTION_KEY` (ifttt's scheme).

## Left to the builder

- Exact module/file layout inside the package; test names; how much of cc's code to copy verbatim
  vs. refactor.
- Precise Copier question wording and defaults; Renovate vs Dependabot.
- Storybook preset details; which lew-ds icons the template's `APP_ICONS` starts with.
- Whether `/db` exposes the PGlite dev server (`stack db dev`) in v1.

## Decided with Will

- npm scope **`@wwchen`** → package `@wwchen/stack`.
- Repo public on GitHub.
- Everyone signs in by email; provider accounts are connected, not used to sign in.
- Self-hosted Better Auth for v1; Neon adapter deferred (approved with the design).
- Will asked for every self-review fix to be applied (2026-12-01): separate `/connections`, one
  user table, seed-parented dev/preview branches, exact workflow pins, Copier ownership classes,
  no package `"use server"`/Tailwind, a smaller v1, pinned Better Auth, shared-limits note.
