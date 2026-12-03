# Auth and notify packages (release N) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Release N of the suite: `@wwchen/stack-notify` and `@wwchen/stack-auth` as packages, passwords and durable sign-in limits in auth, the schema-change process, and an upgrade that moves existing apps with no hand edits.

**Architecture:** Two new workspace packages under `packages/`, built and tested like `packages/stack`. `@wwchen/stack` re-exports them from its old paths (deprecated). The db module of the stack gains drift detection and generate-on-upgrade; the CLI gains `migrate-suite`; Copier tasks run both during `copier update`.

**Tech Stack:** TypeScript 6 (`tsc`), Vitest 5, pnpm 12 workspace, Better Auth 1.7.29, Drizzle ORM 0.45.4 / drizzle-kit 0.31.11, PGlite, Copier 9.19.1, release-please.

**Spec:** `docs/superpowers/specs/2026-12-03-auth-notify-packages-design.md`, `docs/superpowers/specs/2026-12-03-schema-changes-design.md`, `docs/superpowers/specs/2026-12-03-suite-roadmap.md`.

**Not in this plan (release N+1, its own plan):** removing the re-exports and `instance`; the stack's structural types; `coreEnvSchema` and the env fragments. Also not built: shipping a backfill as a custom migration (the schema-change design builds it only when a change needs one; this release's table needs none).

## Global Constraints

- Never name a downstream app anywhere in the repository, commits or PRs (`CLAUDE.md`).
- Commits: conventional subject, at most a one-line body. A new dependency names its reason in the commit body.
- No hard-wrapped prose in comments or Markdown (`node scripts/check-wraps.mjs`).
- Comments state the rule or the reason, not the history.
- Relative imports carry `.ts`; package source never imports `@/`.
- Every dependency and peer is pinned exactly, except workspace packages (`workspace:*`). Versions: `better-auth` 1.7.29, `zod` 4.6.7, `drizzle-orm` 0.45.4, `drizzle-kit` 0.31.11, `next` 16.4.6, `typescript` ~6.0.3, `vitest` 5.0.5, `@electric-sql/pglite` 0.5.10, `@electric-sql/pglite-socket` 0.2.13, `pg` 8.23.1.
- All three packages carry one version (today `0.6.3`).
- Gate before any task is done: `pnpm lint && pnpm -r build && pnpm typecheck && pnpm test`, and `node scripts/check-example.mjs` for tasks that touch `template/` or `examples/`.
- Behaviour for existing apps is unchanged except where the spec says otherwise (durable limits, passwords, routes not served).

## Review Focus

1. An app whose `src/lib/auth.ts` or `src/db/schema.ts` does not have the template's shape (tables passed under other names, user table named `user`): `migrate-suite` must leave the file untouched and print the exact lines to add, never write a half edit. (Task 9)
2. The `rate_limit` table not yet migrated on a database (a dev branch behind): sign-in answers `unavailable` and logs that the table is missing, never a 500 or an unlimited budget. (Task 4)
3. Concurrent requests on one bucket: ten simultaneous hits count ten. (Task 4)
4. `" Owner@Example.com "` and `"owner@example.com"` spend one account budget. (Task 5)
5. A comment or string that mentions `@wwchen/stack/auth` is not rewritten; only import and export specifiers are. (Task 9)

---

## Phase A: packages

### Task 1: Workspace plumbing and `@wwchen/stack-notify`

**Files:**
- Create: `packages/notify/{package.json,tsconfig.json,tsconfig.build.json,vitest.config.ts,README.md,LICENSE}`, `packages/notify/src/index.ts`, `packages/notify/test/mail.test.ts`, `packages/notify/test/boundary.test.ts`
- Modify: `packages/stack/src/mail/index.ts` (becomes a re-export), `packages/stack/package.json` (add `"@wwchen/stack-notify": "workspace:*"`), `packages/stack/test/toolchain.test.ts`, `packages/stack/test/pack.test.ts`, `scripts/sync-pins.mjs`, `.github/workflows/ci.yml`
- Move: `packages/stack/test/mail.test.ts` → `packages/notify/test/mail.test.ts`

**Interfaces:**
- Produces: `@wwchen/stack-notify` exporting `Mail`, `Mailer`, `MailerOptions`, `createMailer`, `mailerFromEnv`, `countSinkLines(path: string): number`, `waitForLink(path: string, afterLine: number, timeoutMs?: number): Promise<string>`.
- Produces: `@wwchen/stack/mail` re-exports all of the above plus `waitForMagicLink` (`= waitForLink`, `@deprecated` pointing to `@wwchen/stack-auth`).

- [ ] **Step 1:** Write `packages/notify/test/boundary.test.ts`: `it("declares no @wwchen/stack dependency in any section")` reads `../package.json` and asserts `dependencies`, `devDependencies`, `peerDependencies`, `optionalDependencies` have no key `@wwchen/stack`. Move `mail.test.ts`, renaming `waitForMagicLink` to `waitForLink`. Add to the stack a test `test/reexports.test.ts` `it("@wwchen/stack/mail still exports what it did")` asserting the module's keys include `createMailer`, `mailerFromEnv`, `countSinkLines`, `waitForMagicLink`.
- [ ] **Step 2:** Run `pnpm --filter @wwchen/stack-notify test` and `pnpm --filter @wwchen/stack test test/reexports.test.ts`. Expected: FAIL (package missing).
- [ ] **Step 3:** Create the package by copying `packages/stack`'s build setup (`tsconfig.build.json` with `rootDir: "src"`, `files: ["dist"]`, `type: module`, `engines.node: "24.x"`, MIT, `repository.directory: "packages/notify"`, version equal to the stack's). Move `src/mail/index.ts` in, renaming the reader. Replace the stack's `src/mail/index.ts` with `export * from "@wwchen/stack-notify"` plus the deprecated alias.
- [ ] **Step 4:** Exempt `@wwchen/*` from exact-pin checks: `toolchain.test.ts` (dependencies may be `workspace:*`), `scripts/sync-pins.mjs` (skip names starting `@wwchen/`). Make `pack.test.ts` loop over `packages/stack`, `packages/notify` (and `packages/auth` once it exists) with the same assertions. In `.github/workflows/ci.yml`, change `pnpm --filter @wwchen/stack build` to `pnpm --filter @wwchen/stack... build` so dependencies build first.
- [ ] **Step 5:** Run the gate. Expected: PASS.
- [ ] **Step 6:** Commit `feat(notify): move mail into @wwchen/stack-notify`.

### Task 2: `@wwchen/stack-auth` moved as is

**Files:**
- Create: `packages/auth/{package.json,tsconfig.json,tsconfig.build.json,vitest.config.ts,README.md,LICENSE}`, `packages/auth/test/boundary.test.ts`, `packages/auth/test/helpers/{database.ts,server-action.ts}`, `packages/auth/test/setup/next-runtime.ts`
- Move: `packages/stack/src/auth/**` → `packages/auth/src/**`; `packages/stack/src/http/{rate-limit,client-ip}.ts` → `packages/auth/src/http/`; tests `auth.test.ts`, `better-auth*.test.ts`, `users.test.ts`, `proxy.test.ts`, `rate-limit.test.ts`, `safe-next.test.ts`, `auth-tables-types.test.ts`, `test/helpers/{auth,google}.ts`, `test/fixtures/{drizzle,schema.ts,user-table}` → `packages/auth/test/`
- Modify: `packages/stack/src/auth/{index,proxy}.ts` and `src/auth/better-auth/index.ts` (re-exports), `src/connections/{index,table}.ts`, `src/next/api.ts`, `src/cli/user-create.ts` (import from `@wwchen/stack-auth`), `packages/stack/package.json` (drop `better-auth`, add `"@wwchen/stack-auth": "workspace:*"`), the stack's remaining tests that used `test/helpers/auth.ts`

**Interfaces:**
- Produces: `@wwchen/stack-auth` (`.`, `./better-auth`, `./proxy`) with exactly today's exports of `@wwchen/stack/auth`, `/auth/better-auth`, `/auth/proxy`.
- Produces: `packages/auth/test/helpers/database.ts` `startTestDatabase(opts: { migrationsFolder: string }): Promise<{ db: NodePgDatabase; url: string; stop(): Promise<void> }>` (a copy of the stack's PGlite harness, test-only), and `server-action.ts` `inServerAction<T>(fn: () => Promise<T>, headers?: HeadersInit): Promise<T>` (copy of `src/testing/next.ts`).
- Dependencies: `better-auth`, `zod`, `@wwchen/stack-notify` (`workspace:*`); peers `next`, `drizzle-orm`; dev: PGlite, pglite-socket, pg, drizzle-kit, vitest, typescript, `@types/*`.

- [ ] **Step 1:** Boundary test as in Task 1. Extend `test/reexports.test.ts` in the stack: `/auth`, `/auth/better-auth`, `/auth/proxy` each still export every name they did (list them from today's `src/auth/index.ts`, `better-auth/index.ts`, `proxy.ts`).
- [ ] **Step 2:** Run both packages' tests. Expected: FAIL.
- [ ] **Step 3:** Move the files with `git mv`, rewrite the moved code's imports (`../../mail/index.ts` → `@wwchen/stack-notify`, `../http/*` → `./http/*`), write the two test helpers, point moved tests at them. Replace the stack's auth modules with `export *` re-exports; every re-exported entry carries `@deprecated Import from "@wwchen/stack-auth…"`.
- [ ] **Step 4:** Run the gate. Expected: PASS, with the moved tests unchanged in substance.
- [ ] **Step 5:** Commit `feat(auth): move auth into @wwchen/stack-auth`.

### Task 3: Rate-limit stores

**Files:**
- Create: `packages/auth/src/limits.ts`, `packages/auth/test/limits.test.ts`
- Modify: `packages/auth/src/types.ts`, `packages/auth/src/index.ts`

**Interfaces:**
- Produces: `type RateLimitStore = { hit(bucket: string, limit: number, windowMs: number): Promise<{ allowed: boolean; retryAfterSeconds: number }> }`; `memoryRateLimitStore(): RateLimitStore` (today's in-memory buckets and sweep, behind the interface); `rateLimitedResponse(retryAfterSeconds: number): Response` (today's 429 envelope with `Retry-After`).
- Produces: `AuthProvider.limiter?: RateLimitStore`.
- `createAuth` spends every budget through `provider.limiter ?? memoryRateLimitStore()`; `handler` awaits it. The exported sync `rateLimit()` stays as it is, for apps' own routes.

- [ ] **Step 1:** Tests: `memoryRateLimitStore` allows `limit` hits then refuses with `retryAfterSeconds >= 1`; a new window allows again (inject `now`); `createAuth` with a fake `limiter` routes magic-link, Google and handler budgets through it with buckets `<ip>:/api/auth/sign-in/magic-link` and `<ip>:<route path>`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement; `auth.test.ts` and `rate-limit.test.ts` stay green.
- [ ] **Step 4:** Gate. Commit `feat(auth): spend sign-in budgets through a rate-limit store`.

### Task 4: The `rate_limit` table and the database store

**Files:**
- Modify: `packages/auth/src/better-auth/tables.ts`, `packages/auth/src/better-auth/index.ts`
- Create: `packages/auth/src/better-auth/limits.ts`, `packages/auth/test/better-auth-limits.test.ts`; a fixture migration for the table in `packages/auth/test/fixtures/drizzle/` generated with drizzle-kit

**Interfaces:**
- Produces: `authTables()` returns `{ appUser, session, account, verification, rateLimit }`; `rateLimit = pgTable("rate_limit", { key: text("key").primaryKey(), count: integer("count").notNull(), windowStart: timestamp("window_start", { withTimezone: true }).notNull() })`.
- Produces: `AuthTables.rateLimit` optional. `databaseRateLimitStore(db, table, secret: string): RateLimitStore`; `betterAuthProvider` sets `limiter` to it when `tables.rateLimit` is given, else leaves it unset and logs `[auth] tables.rateLimit missing: sign-in limits are per instance` once.
- Key: `createHmac("sha256", secret).update(bucket).digest("hex")`. One statement per hit: `INSERT … ON CONFLICT (key) DO UPDATE` that resets `count` to 1 and `window_start` to `now()` when the window has passed, else increments; `RETURNING count, window_start`. Expired rows: at most once a minute per instance, `DELETE … WHERE window_start < now() - <windowMs>`.

- [ ] **Step 1:** Tests: allows `limit` hits then refuses; no row's `key` contains the bucket text or an `@`; ten concurrent `hit`s on one bucket leave `count = 10` (Review Focus 3); a hit after the window resets to 1; without `tables.rateLimit` the warning is logged once and the memory store is used; with the table passed but not migrated, `requestMagicLink` answers `{ ok: false, code: "unavailable" }` and logs `rate_limit` (Review Focus 2).
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement. A store error is caught in `createAuth`'s budget check and answers `unavailable` (handler: 503 envelope `unavailable`), never allowing the request through.
- [ ] **Step 4:** Gate. Commit `feat(auth): durable sign-in limits in a rate_limit table`.

### Task 5: Password interface

**Files:**
- Create: `packages/auth/src/better-auth/password.ts`, `packages/auth/test/password.test.ts`
- Modify: `packages/auth/src/types.ts`, `packages/auth/src/index.ts`, `packages/auth/src/better-auth/index.ts`

**Interfaces:**
- Produces in `types.ts`: `AuthErrorCode` gains `"refused"`; `type PasswordSetResult = { ok: true; outcome: "set" | "changed" | "reset" } | { ok: false; code: "current_password_required" | "wrong_password" | "invalid_password" | "unauthenticated" | "unavailable" }`; `AuthProvider.password?: { signIn(email: string, password: string, headers: Headers): Promise<"signed_in" | "refused">; has(userId: string): Promise<boolean>; set(input: { headers: Headers; currentPassword?: string; newPassword: string; resetWindowMs: number }): Promise<PasswordSetResult> }`.
- Produces on `StackAuth`: `signInWithPassword(input: { email: string; password: string }): Promise<AuthResult>`; `password: { has(): Promise<boolean>; set(input: { currentPassword?: string; newPassword: string }): Promise<PasswordSetResult> }`.
- Produces `CreateAuthOptions`: `passwordRateLimitPerHour?: number` (default `rateLimitPerHour`), `passwordRateLimitPerAccountPerHour?: number` (default 10), `passwordResetWindowSeconds?: number` (default 900).
- Buckets: `<ip>:/api/auth/sign-in/email` and `account:<normaliseEmail(email)>`; both spent on every attempt.

- [ ] **Step 1:** Tests (PGlite, provider with `emailAndPassword`): wrong password, unknown email and a user with no password each answer `{ ok: false, code: "refused" }`; the account budget is shared by `" Owner@Example.com "` and `"owner@example.com"` (Review Focus 4) and is spent for unknown emails; per-address and per-account limits each refuse with `rate_limited`; `set`: `set` with no password, `changed` with the right current one, `wrong_password` with a wrong one, `reset` inside the window, `current_password_required` outside it (inject the session's `createdAt` age), `invalid_password` outside length bounds, `unauthenticated` with no session; change and reset delete every other session of the user and keep the caller's; without `emailAndPassword` every member answers `unavailable` and `has()` is false.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement `password.ts` with Better Auth's `api.signInEmail`, `api.setPassword`, `api.changePassword`, and `$context.internalAdapter` (`findCredentialAccount`, `updatePassword`, `listSessions`, `deleteSessions`, `password.hash`). `signIn` sets cookies through `nextCookies()`, so it runs in a server action.
- [ ] **Step 4:** Gate. Commit `feat(auth): password sign-in and password changes through StackAuth`.

### Task 6: Routes not served, deprecations

**Files:**
- Modify: `packages/auth/src/better-auth/index.ts`, `packages/auth/src/index.ts`
- Create: `packages/auth/test/routes-not-served.test.ts`

**Interfaces:**
- Produces: `PASSWORD_ROUTES = ["/sign-in/email", "/sign-up/email", "/change-password", "/verify-password", "/request-password-reset", "/reset-password", "/reset-password/:token", "/verify-email"]` passed as Better Auth's `disabledPaths` (`:token` expanded as Better Auth matches it), always, whether passwords are on or not. `NOT_SERVED` keeps its backstop role.
- Produces: `waitForMagicLink` exported from `@wwchen/stack-auth` (built on notify's `waitForLink`); `BetterAuthProvider.instance` marked `@deprecated`.

- [ ] **Step 1:** Tests: each route answers 404 over HTTP with passwords on and off; a test reads `better-auth`'s endpoint paths (from `auth.api` keys' `path`) and fails when one matching `/password|sign-up|sign-in\/email|verify-email/` is not in `PASSWORD_ROUTES`; in-process `signInWithPassword` still works with the routes disabled.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Gate. Commit `feat(auth): serve none of Better Auth's password routes`.

## Phase B: schema changes (stack `db` module)

### Task 7: Drift detection and the additive rule

**Files:**
- Create: `packages/stack/src/db/schema-changes.ts`, `packages/stack/src/cli/db.ts`, `packages/stack/test/schema-changes.test.ts`
- Modify: `packages/stack/src/cli/index.ts` (commands and usage), `packages/stack/package.json` (peer `drizzle-kit` 0.31.11, optional; reason: drift detection uses `drizzle-kit/api`)

**Interfaces:**
- Produces: `pendingStatements(schema: Record<string, unknown>, migrationsFolder: string): Promise<string[]>` (latest `meta/*_snapshot.json` vs `generateDrizzleJson(schema)`, through `generateMigration`); `contractStatements(sql: string): string[]` (each `DROP`, `RENAME`, and `ADD COLUMN … NOT NULL` without `DEFAULT`).
- Produces CLI: `stack db:check` (imports the app's `src/db/schema.ts`, exits 1 and prints the statements when any are pending); `stack db:upgrade` (when statements are pending, runs `pnpm exec drizzle-kit generate --name stack_<installed stack version with dots as underscores>`; else prints nothing and exits 0).

- [ ] **Step 1:** Tests on fixtures: an up-to-date folder gives `[]`; a schema with one extra table gives its `CREATE TABLE`; `contractStatements` flags a drop, a rename and a `NOT NULL` add, and passes a nullable add and a defaulted `NOT NULL` add; `db:upgrade` runs the generate command with the expected name only when statements are pending (fake CLI exec); a repository test fails when any migration in `template/drizzle/` after `0000` has a contract statement.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Gate. Commit `feat(db): detect schema drift and generate stack migrations on upgrade`.

### Task 8: Stop at a required release

**Files:**
- Modify: `template/.github/workflows/copier-update.yml`, `packages/stack/test/workflows.test.ts`, `release-please-config.json` is unchanged; `docs/upgrading.md`

**Interfaces:**
- Consumes: a release's `package.json` field `"stack": { "requiresDeployed": "<version>" }` on `@wwchen/stack`.
- Produces: after the workflow picks `VERSION`, it reads `npm view @wwchen/stack@$VERSION stack.requiresDeployed`; when set and the app's current `@wwchen/stack` is older, `VERSION` becomes that release and the PR body says the later one follows next week.

- [ ] **Step 1:** Tests in `workflows.test.ts`: the bump step reads `stack.requiresDeployed`; it compares against the app's current version; the PR body mentions the stop.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement in the workflow's existing Node snippet (semver compare of `X.Y.Z` without a library). Document the field in `docs/upgrading.md`.
- [ ] **Step 4:** Gate. Commit `feat(template): stop an upgrade at a release that must be deployed first`.

## Phase C: moving apps

### Task 9: `stack migrate-suite`

**Files:**
- Create: `packages/stack/src/cli/migrate-suite.ts`, `packages/stack/test/migrate-suite.test.ts`, fixtures `packages/stack/test/fixtures/migrate-suite/{template-shaped,custom-shaped,already-migrated}/`
- Modify: `packages/stack/src/cli/index.ts`, `packages/stack/package.json` (peer `typescript` ~6.0.3; reason: the rewrite parses imports with the compiler API, which every app already installs)

**Interfaces:**
- Produces CLI: `stack migrate-suite [--expect <version>]`. With `--expect` other than `workspace:*`, refuses (exit 1, message "Upgrade @wwchen/stack to <version> first") when the installed stack differs.
- Effects, in order: (1) add to the app's `package.json` dependencies every `@wwchen/stack-*` the installed stack depends on, at the installed stack's version, when missing; (2) in every git-tracked `.ts`, `.tsx`, `.mts` file, rewrite import and export specifiers (static and dynamic `import()` string literals): `@wwchen/stack/auth` → `@wwchen/stack-auth`, `@wwchen/stack/auth/better-auth` → `@wwchen/stack-auth/better-auth`, `@wwchen/stack/auth/proxy` → `@wwchen/stack-auth/proxy`, `@wwchen/stack/mail` → `@wwchen/stack-notify`, except a file importing `waitForMagicLink` from `@wwchen/stack/mail`, whose specifier becomes `@wwchen/stack-auth`; (3) add `rateLimit` to the destructuring `export const { … } = authTables(…)` in `src/db/schema.ts`, and to the `tables: { … }` object of `betterAuthProvider(…)` and its import in `src/lib/auth.ts`, only when each has exactly the template's shape; otherwise print the lines to add and leave the file untouched; (4) run `pnpm install` when `package.json` changed. A second run changes nothing.

- [ ] **Step 1:** Tests: the template-shaped fixture is fully migrated and typechecks; running twice leaves no diff; the custom-shaped fixture (user table `user`, tables passed by other names) is untouched in `schema.ts` and `auth.ts`, and the printed lines name both edits (Review Focus 1); a comment and a string containing `@wwchen/stack/auth` are unchanged (Review Focus 5); `--expect 9.9.9` refuses with the message.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement with `typescript`'s `createSourceFile`, editing text at specifier positions.
- [ ] **Step 4:** Gate. Commit `feat(cli): migrate an app onto the suite's packages`.

### Task 10: Template, example and app CI

**Files:**
- Modify: `template/package.json.jinja` (add `@wwchen/stack-auth` and `@wwchen/stack-notify` at `{{ stack_version }}`), every template file importing the old paths (`src/proxy.ts`, `src/app/(auth)/actions.ts`, `src/app/(auth)/sign-in/page.tsx.jinja`, `src/db/schema.ts`, `src/lib/auth.ts.jinja` with `rateLimit`, `src/lib/mail.ts`, `tests/**`), `copier.yml` `_tasks`, `.github/workflows/app-ci.yml`, `examples/basic/**` (regenerated)
- Create: `template/drizzle/0001_stack_rate_limit.sql` and its snapshot and journal entry (generated by `drizzle-kit generate --name stack_rate_limit` in the example, then copied)

**Interfaces:**
- `_tasks` becomes: git init (unchanged), `pnpm install`, `pnpm exec stack migrate-suite --expect {{ stack_version }}`, `pnpm exec stack db:upgrade`, `pnpm exec stack sync-blocks`.
- `app-ci.yml` gate job runs `pnpm exec stack db:check` after typecheck.

- [ ] **Step 1:** Run `node scripts/check-example.mjs` after editing the template only. Expected: FAIL (example differs).
- [ ] **Step 2:** Regenerate the example, add the migration, update `workflows.test.ts` / `toolchain.test.ts` / `copier-tasks.test.ts` expectations for the new tasks and CI step.
- [ ] **Step 3:** Gate including `check-example.mjs`. Expected: PASS; `pnpm exec stack db:check` in `examples/basic` exits 0.
- [ ] **Step 4:** Commit `feat(template): use the auth and notify packages`.

## Phase D: release

### Task 11: Releasing three packages

**Files:**
- Modify: `release-please-config.json` (`extra-files` adds `packages/auth/package.json`, `packages/notify/package.json`), `.github/workflows/release.yml`, `packages/stack/test/workflows.test.ts`, `docs/runbook.md`, `README.md` (package table)

**Interfaces:**
- `release.yml` publish job: build with `pnpm -r build`, test with `pnpm -r test`; for each of `notify`, `auth`, `stack`: check `package.json` version equals the tag, skip when `npm view @wwchen/<name>@<version> version` answers, else `pnpm pack` and `npm publish <tarball> --provenance --access public`.

- [ ] **Step 1:** Tests in `workflows.test.ts`: the three packages publish in that order; each is packed with `pnpm pack`; a published version is skipped; each version is checked against the tag.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement. `docs/upgrading.md`: a release whose package tables changed says so under a "Database" heading in its release notes (the owner adds it to the release-please PR). Runbook: the owner's one-time step (publish `0.0.0` of each new name by hand, add the trusted publisher, within two days of release N's publish).
- [ ] **Step 4:** Gate. Commit `build: release notify and auth with the stack`.
