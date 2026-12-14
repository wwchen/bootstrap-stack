# Assume Roles Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Admins view the app as a user and impersonate people, per environment and configured in `stack.config.ts`; lower environments sign in without mail.

**Architecture:** The acting state is two columns on sign-in's session row, read in the session read Better Auth already makes. `createAuth` turns the raw session into the effective one (`Session.acting`) and enforces "see only" in `getSession` (server actions) and `gate()` (API routes). `stack sync` writes the resolved configuration into an owned file that `src/lib/auth.ts` passes to `createAuth` as a required option. Signing in without mail is the magic-link flow with the link handed back instead of mailed.

**Tech Stack:** TypeScript 6, Next.js 16, Better Auth 1.7 (magic link), Drizzle 0.45.4 and drizzle-kit 0.31.11, PGlite, Vitest 5, Copier 9.19.1, the TypeScript compiler API for the codemod.

**Spec:** `docs/superpowers/specs/2026-12-14-assume-roles-design.md`

## Global Constraints

- Repository rules (`CLAUDE.md`): no downstream app named or described anywhere; conventional commit subjects, at most a one-line body; never hard-wrap prose (`node scripts/check-wraps.mjs --fix`); describe what is, never what was.
- Gate before the PR: `pnpm example` (Copier on `PATH`), `pnpm lint`, `pnpm typecheck`, `pnpm test`.
- Signing in without mail is refused in production by type and by runtime, whatever the configuration; it is also refused when the database is production's endpoint or cannot be told apart from it.
- Schema changes are additive only (no rename, no drop, no new `NOT NULL` column without a default).
- The core (`@wwchen/stack`) imports no optional package; its only change is the gate's method input and the 403 answer.
- `src/proxy.ts` stays free of the database and of Better Auth.
- The real user's stored role decides every start and every request; an acting admin's role is re-read at each request.
- Defaults: `viewAsUser` true in every environment; `impersonate` `{ production: "see", preview: "act", development: "act" }`; `signInWithoutMail` `{ preview: "secret", development: true }`.
- `PREVIEW_SIGN_IN_SECRET`: optional, at least 32 characters, compared in constant time, never set for Production.
- Copy: the banner says `Impersonating <email> (see only)` / `Impersonating <email>` / `Viewing as a user`, with a `Back to me` button; the gate's refusal is `403 { error: { code: "read_only", message: "This session may only read." } }`.

## Review Focus

1. An admin demoted with `stack user:role` while impersonating: their next request is their own, and they cannot start again. (Task 6 test `stops acting for an admin who is no longer one`.)
2. A target user deleted while being impersonated: the next request is the admin's own, not a crash. (Task 6 test `ends an impersonation whose target is gone`.)
3. Local development pointed at production's database with `ALLOW_REMOTE_DATABASE=1`: signing in without mail is refused. (Task 4 test `refuses on production's database from development`.)
4. The configuration changed to turn a mode off while a session is in it: treated as not acting at the next request, the row untouched. (Task 6 test `ignores a mode the configuration no longer allows`.)
5. `next` from the mail-free form or route pointing off-site: the link lands on `/`. (Task 7 test `keeps next on this site`.)

---

## File Structure

- `packages/stack/src/stack/contracts.ts`, `packages/stack/src/next/api.ts`: the gate's method input and 403.
- `packages/db/src/target.ts` (unchanged), new subpath `@wwchen/stack-db/target` in `packages/db/package.json`.
- `packages/auth/src/better-auth/tables.ts`: session columns, `assumeEvent`.
- `packages/auth/src/assume/config.ts` (new): settings, defaults, resolution, environment.
- `packages/auth/src/assume/without-mail.ts` (new): when signing in without mail is allowed.
- `packages/auth/src/assume/doctor.ts` (new): the `stack doctor` checks.
- `packages/auth/src/better-auth/assume.ts` (new): the provider's acting state, lookups and records.
- `packages/auth/src/better-auth/index.ts`: session fields, `getSession`'s raw fields, `linkWithoutMail`.
- `packages/auth/src/types.ts`, `packages/auth/src/index.ts`, `packages/auth/src/gate.ts`: the effective session, enforcement, the assume API.
- `packages/auth/src/stack.ts`, `packages/auth/files/…`, `packages/auth/blocks/…`, `packages/auth/src/env.ts`: settings, owned files, agent rules, env.
- `template/…`, `packages/connections/src/index.ts` (type only): the app's side.
- `packages/upgrade/src/release-0-14/` (new): the codemod.
- Docs: `packages/auth/README.md`, `docs/runbook.md`, `docs/upgrading.md`, the spec (one line).

---

### Task 1: The core gate learns the method and can answer 403

**Files:**
- Modify: `packages/stack/src/stack/contracts.ts`, `packages/stack/src/next/api.ts`
- Test: `packages/stack/test/api.test.ts`

**Interfaces:**
- Produces: `type GateResult<P> = { ok: true; principal: P } | { ok: false; status: 401 | 403 | 404 }`; `type Gate<P> = (headers: Headers, request: { method: string }) => Promise<GateResult<P>>`. `apiHandler` calls `opts.gate(req.headers, { method: req.method })` and answers 403 as `apiError(403, "read_only", "This session may only read.")`.

- [ ] **Step 1: Write the failing tests** in `api.test.ts`: `passes the request method to the gate` (a gate that records its second argument; a `PATCH` request; expect `{ method: "PATCH" }`), and `answers a 403 gate as read_only` (gate returns `{ ok: false, status: 403 }`; expect status 403 and body `{ error: { code: "read_only", message: "This session may only read." } }`).
- [ ] **Step 2: Run** `pnpm --dir packages/stack exec vitest run test/api.test.ts`. Expected: both FAIL.
- [ ] **Step 3: Implement** the two types and `apiHandler`'s call and mapping. Update `api.ts`'s doc comment: the gate's 403 is only ever "this session may only read"; nothing else a gate refuses is a 403.
- [ ] **Step 4: Run** the same command, then `pnpm --dir packages/stack exec tsc --noEmit`. Expected: PASS, no type errors.
- [ ] **Step 5: Commit** `feat(stack): the API gate gets the method and can answer read_only`.

### Task 2: `@wwchen/stack-db/target`

**Files:**
- Modify: `packages/db/package.json` (exports), `packages/db/test/boundary.test.ts` or the pack test that lists exports, if one asserts the export list
- Test: `packages/db/test/target.test.ts` (existing; add an import test)

**Interfaces:**
- Produces: `import { endpointOf, isLoopbackUrl } from "@wwchen/stack-db/target"` (types and runtime from `dist/target.js`). The module imports nothing heavy.

- [ ] **Step 1: Write the failing test** `is importable from its own subpath`: import both functions through the package name and assert `isLoopbackUrl("postgres://u:p@127.0.0.1:5432/db") === true` and `endpointOf("ep-a-pooler.eu.aws.neon.tech") === endpointOf("ep-a.eu.aws.neon.tech")`.
- [ ] **Step 2: Run** `pnpm --dir packages/db exec vitest run test/target.test.ts`. Expected: FAIL, subpath not exported.
- [ ] **Step 3: Add** the `./target` export (types and default, as the other subpaths) and update any test that pins the export list.
- [ ] **Step 4: Run** `pnpm --dir packages/db test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(db): export the database target helpers at /target`.

### Task 3: Sign-in's tables: session columns and `assume_event`

**Files:**
- Modify: `packages/auth/src/better-auth/tables.ts`, `packages/auth/src/better-auth/index.ts` (session `additionalFields`, the four-tables comment), `packages/auth/test/fixtures/schema.ts`, `packages/auth/test/helpers/auth.ts` (`fixtureTables`)
- Create: `packages/auth/test/fixtures/drizzle/0001_*.sql` and snapshot (generated), `template/drizzle/0003_stack_assume.sql`, `template/drizzle/meta/0003_snapshot.json`, journal entries in `template/drizzle/meta/_journal.json` and `_journal.json.jinja`
- Test: `packages/auth/test/template-migrations.test.ts` (existing, must pass), `packages/auth/test/auth-tables-types.test.ts`

**Interfaces:**
- Produces: `authTables()` returns `{ appUser, session, account, verification, assumeEvent }`; `AuthTables` includes `assumeEvent`. Session gains `impersonatingUserId: uuid("impersonating_user_id").references(() => appUser.id, { onDelete: "set null" })` and `viewAsUser: boolean("view_as_user").notNull().default(false)`. `assumeEvent = pgTable("assume_event", { id: uuid pk defaultRandom, sessionId: text("session_id"), actorUserId: uuid("actor_user_id") references appUser on delete set null, actorEmail: text("actor_email"), targetUserId: uuid("target_user_id") references appUser on delete set null, targetEmail: text("target_email"), kind: text("kind").notNull(), mode: text("mode"), environment: text("environment").notNull(), clientAddress: text("client_address"), startedAt: timestamptz notNull defaultNow, endedAt: timestamptz })`, with an index on `session_id`. Better Auth's `session.additionalFields`: `impersonatingUserId: { type: "string", required: false, input: false }`, `viewAsUser: { type: "boolean", required: false, input: false, defaultValue: false }`.

- [ ] **Step 1: Write the failing type test** in `auth-tables-types.test.ts`: `authTables()` has `assumeEvent`, and `session` has `impersonatingUserId` and `viewAsUser` (`expectTypeOf`).
- [ ] **Step 2: Run** `pnpm --dir packages/auth exec vitest run test/auth-tables-types.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the columns and table; replace both "no app column is ever added" comments with: Better Auth owns these four tables; sign-in's own columns on `session` (the acting state) are declared to it as fields it never takes from a caller, and only the stack writes them.
- [ ] **Step 4: Regenerate** the fixture migration: `cd packages/auth && pnpm exec drizzle-kit generate --config test/fixtures/drizzle.config.ts`; add `assumeEvent` to `fixtureTables`. Generate the template's `0003_stack_assume` migration the way `0002_stack_drop_rate_limit` was made (commit b8c7539), keeping both journals in step.
- [ ] **Step 5: Run** `pnpm --dir packages/auth test`. Expected: PASS, including `template-migrations.test.ts` (no pending migration) and the schema-changes additive check in `packages/db`.
- [ ] **Step 6: Commit** `feat(auth): session acting columns and the assume_event table`.

### Task 4: Configuration, environment and the mail-free rule

**Files:**
- Create: `packages/auth/src/assume/config.ts`, `packages/auth/src/assume/without-mail.ts`
- Modify: `packages/auth/src/env.ts` (`PREVIEW_SIGN_IN_SECRET: z.string().min(32).optional()`), `packages/auth/src/index.ts` (re-exports), `packages/auth/blocks/env.example` (the variable, commented, preview only)
- Test: `packages/auth/test/assume-config.test.ts`, `packages/auth/test/without-mail.test.ts`, `packages/auth/test/env.test.ts`

**Interfaces:**
- Produces, from `@wwchen/stack-auth`:
  - `type Environment = "production" | "preview" | "development"`; `type ImpersonateMode = "see" | "act"`.
  - `type AssumeSettings = { viewAsUser?: Partial<Record<Environment, boolean>>; impersonate?: Partial<Record<Environment, false | ImpersonateMode>>; signInWithoutMail?: { preview?: false | "secret" | true; development?: boolean } }`.
  - `type AssumeConfig` = the same with every key required.
  - `const DEFAULT_ASSUME: AssumeConfig` (Global Constraints' defaults).
  - `resolveAssume(settings?: AssumeSettings): AssumeConfig`: defaults per key and per environment; throws `Error` naming the key for an unknown key, a wrong value, or any `production` key under `signInWithoutMail`.
  - `environmentOf(source: EnvSource): Environment`: `VERCEL_ENV` production → production; preview → preview; `VERCEL_ENV` unset and `NODE_ENV` production → production; else development.
  - `type WithoutMail = false | "open" | "secret"`; `withoutMailFor(config: AssumeConfig, source: EnvSource): WithoutMail`.
- `withoutMailFor`: production → false; preview → `true` "open", `"secret"` "secret" only when `PREVIEW_SIGN_IN_SECRET` is set, else false; development → `true` "open"; then false unless the database is safe: `isLoopbackUrl(DATABASE_URL)`, or `PRODUCTION_DATABASE_HOST` non-empty and `endpointOf(DATABASE_URL) !== endpointOf(PRODUCTION_DATABASE_HOST)` (from `@wwchen/stack-db/target`).

- [ ] **Step 1: Write the failing tests.** `assume-config.test.ts`: `resolves nothing to the defaults` (`resolveAssume()` equals `DEFAULT_ASSUME`); `fills each environment it is not given` (`{ impersonate: { production: false } }` → `{ production: false, preview: "act", development: "act" }`); `refuses signInWithoutMail in production` (`resolveAssume({ signInWithoutMail: { production: true } } as never)` throws /production/); `refuses an unknown key`; `environmentOf` table: `{ VERCEL_ENV: "production" }` production, `{ VERCEL_ENV: "preview", NODE_ENV: "production" }` preview, `{ NODE_ENV: "production" }` production, `{ NODE_ENV: "development" }` development, `{ VERCEL_ENV: "development", NODE_ENV: "development" }` development, `{}` development. `without-mail.test.ts`: `never in production` (production source with a loopback database and every setting on → false); `preview with secret` (secret set → "secret"; unset → false); `development on a loopback database` → "open"; `refuses on production's database from development` (`DATABASE_URL` endpoint equal to `PRODUCTION_DATABASE_HOST`'s, `ALLOW_REMOTE_DATABASE: "1"` → false); `refuses a remote database it cannot tell` (no `PRODUCTION_DATABASE_HOST` → false); `allows a known dev branch` (different endpoint → "open"). `env.test.ts`: a 31-character `PREVIEW_SIGN_IN_SECRET` fails parsing.
- [ ] **Step 2: Run** `pnpm --dir packages/auth exec vitest run test/assume-config.test.ts test/without-mail.test.ts test/env.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** both modules (no imports beyond `@wwchen/stack`'s types and `@wwchen/stack-db/target`), the env variable and the re-exports.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(auth): assume settings, environments and the mail-free rule`.

### Task 5: The provider: raw acting fields, lookups, records, links without mail

**Files:**
- Create: `packages/auth/src/better-auth/assume.ts`
- Modify: `packages/auth/src/types.ts`, `packages/auth/src/better-auth/index.ts`
- Test: `packages/auth/test/better-auth-assume.test.ts`

**Interfaces:**
- Consumes: Task 3's tables, Task 4's `Environment`.
- Produces in `types.ts`:
  - `type ProviderSession = Session & { id: string; impersonatingUserId: string | null; viewAsUser: boolean }`; `AuthProvider.getSession(headers): Promise<ProviderSession | null>`.
  - `AuthProvider.signIn.linkWithoutMail(email: string, next: string): Promise<string | null>`: the magic link Better Auth would mail, never mailed; null for an invalid or unknown email.
  - `type AssumeEventInput = { sessionId: string | null; actor: AppUser | null; target: AppUser | null; kind: "impersonate" | "view_as_user" | "sign_in_without_mail"; mode: ImpersonateMode | "view_as_user" | null; environment: Environment; clientAddress: string | null }`.
  - `AuthProvider.assume: { setState(sessionId: string, state: { impersonatingUserId: string | null; viewAsUser: boolean }): Promise<void>; userById(id: string): Promise<AppUser | null>; userByEmail(email: string): Promise<AppUser | null>; record(event: AssumeEventInput): Promise<void>; endRecords(sessionId: string): Promise<void> }`.
- `linkWithoutMail` runs `auth.api.signInMagicLink` inside an `AsyncLocalStorage` capture; `sendMagicLink` stores the URL in the capture instead of mailing when one is active. Nothing over HTTP can set the capture.

- [ ] **Step 1: Write the failing tests** (PGlite harness, `startAuth()`): `returns the raw acting fields` (sign in by magic link, `assume.setState(id, { impersonatingUserId: other.id, viewAsUser: false })`, `getSession` has them); `links without mail` (`linkWithoutMail(email, "/x")` returns a URL; `countSinkLines(sink)` unchanged; opening it signs in as that user); `refuses an unknown email` (null, and nothing mailed); `records and ends events` (`record` then `endRecords(sessionId)` sets `endedAt` on that session's open rows only); `finds users by id and email` (normalised email); `deleting the target clears the column` (`users.remove(target)` → `impersonatingUserId` null).
- [ ] **Step 2: Run** `pnpm --dir packages/auth exec vitest run test/better-auth-assume.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** `createAssume(db, tables)` in `better-auth/assume.ts`, the session fields in `getSession`, and `linkWithoutMail`.
- [ ] **Step 4: Run** `pnpm --dir packages/auth test`. Expected: PASS (existing provider tests unchanged).
- [ ] **Step 5: Commit** `feat(auth): the provider's acting state, records and links without mail`.

### Task 6: `createAuth`: the effective session and its enforcement

**Files:**
- Modify: `packages/auth/src/index.ts`, `packages/auth/src/gate.ts`, `packages/auth/src/types.ts`
- Test: `packages/auth/test/assume.test.ts` (new), `packages/auth/test/gate.test.ts`, `packages/auth/test/auth.test.ts` (every `createAuth` call gains `assume: DEFAULT_ASSUME`)

**Interfaces:**
- Consumes: Tasks 4 and 5.
- Produces:
  - `type Acting = { mode: "view_as_user"; realUser: AppUser } | { mode: ImpersonateMode; realUser: AppUser; impersonating: AppUser }`; `Session` gains `acting?: Acting`.
  - `CreateAuthOptions` gains `assume: AssumeConfig` (required) and `env?: EnvSource` (default `process.env`; read for `VERCEL_ENV`, `NODE_ENV`, `DATABASE_URL`, `PRODUCTION_DATABASE_HOST`, `PREVIEW_SIGN_IN_SECRET`).
  - `class ReadOnlySessionError extends Error`, exported.
  - `StackAuth.assume: { options(): Promise<{ impersonate: false | ImpersonateMode; viewAsUser: boolean; acting: Acting | null }>; impersonate(email: string): Promise<AssumeResult>; viewAsUser(): Promise<AssumeResult>; stop(): Promise<void> }`; `type AssumeResult = { ok: true } | { ok: false; code: "not_allowed" | "unknown_user" | "self" }`.
  - `StackAuth.withoutMail(): WithoutMail`; `StackAuth.signInWithoutMail(input: { email: string; next?: string; secret?: string; clientAddress?: string | null }): Promise<AuthResult>`.
- Rules: the effective session is the raw one when the real user is not an admin or the configuration does not allow the stored mode in this environment; impersonating loads the target with `userById` (missing → not acting); viewing as a user gives role `user`. `getSession`/`requireSession` throw `ReadOnlySessionError` when the mode is `"see"` and the headers have `next-action`. `gate()` answers 403 to a `"see"` session for any method but GET and HEAD. `handler` answers 404 while acting to every path but `/api/auth/get-session` and `/api/auth/sign-out`. `password.has` answers false and `password.set` `unavailable` while acting. Start/stop: `impersonate` needs an admin real user, `impersonate[env]` not false, a known target that is not themselves; it ends the session's open records, sets the state and records the start. `stop` always works for the real user. `signOut` ends the session's records first. `signInWithoutMail`: `withoutMail()` false → `unavailable`; `"secret"` and a missing or wrong secret (constant-time) → `refused`; `linkWithoutMail(email, safeNext(next))` null → `refused`; else records `sign_in_without_mail` and answers `{ ok: true, redirect: link }`. `options()` and every start/stop read the real session, never throwing `ReadOnlySessionError`.

- [ ] **Step 1: Write the failing tests** in `assume.test.ts` (PGlite harness, a real `createAuth`, headers with the session cookie): `impersonates a user` (effective `user` is the target, `acting.realUser` the admin, a row in `assume_event`); `views as a user` (role `user`, `requireAdmin` path 404s); `refuses a non-admin` (`not_allowed`); `refuses impersonating oneself` (`self`); `refuses an unknown email` (`unknown_user`); `stops acting for an admin who is no longer one` (`users.setRole(admin, "user")` while impersonating → next `getSession` is the admin's own, `options()` all off); `ends an impersonation whose target is gone`; `ignores a mode the configuration no longer allows` (impersonate with `act`, rebuild `createAuth` with `impersonate.preview: false` → not acting, the column unchanged); `throws ReadOnlySessionError in a see-only server action` (`next-action` header) and not without it; `stop works while seeing only` (with `next-action`); `blocks Better Auth routes while acting` (`/api/auth/update-user` → 404; `/api/auth/get-session` not 404); `password while acting` (`has` false, `set` `unavailable`); `signing out ends the records`; `signs in without mail in development`; `refuses without mail in production` (`env: { VERCEL_ENV: "production" }` → `unavailable`); `needs the secret on a preview` (wrong → `refused`, right → redirect). In `gate.test.ts`: `answers 403 to a see-only session's POST` and `admits its GET`.
- [ ] **Step 2: Run** `pnpm --dir packages/auth exec vitest run test/assume.test.ts test/gate.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** in `index.ts` (an internal `resolve(headers)` that never throws, used by `assume.*`, `handler`, `signOut`; the public `getSession` adds the read-only check) and `gate.ts` (`sessionGate` takes the method).
- [ ] **Step 4: Run** `pnpm --dir packages/auth test && pnpm --dir packages/auth exec tsc --noEmit`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(auth): view as a user, impersonate and sign in without mail`.

### Task 7: The app's side: settings, owned files, doctor, template

**Files:**
- Create: `packages/auth/files/src/lib/assume.ts` (rendered), `packages/auth/files/src/app/api/auth/without-mail/route.ts`, `packages/auth/files/src/app/(auth)/assume-banner.tsx`, `packages/auth/files/src/app/(auth)/assume-picker.tsx`, `packages/auth/files/src/app/(auth)/sign-in-without-mail.tsx`, `packages/auth/src/assume/doctor.ts`
- Modify: `packages/auth/src/stack.ts` (`AuthSettings.assume?: AssumeSettings`, `OWNED_FILES`, render, `doctorChecks`), `packages/auth/files/src/app/(auth)/actions.ts`, `packages/auth/blocks/CLAUDE.md` and `AGENTS.md`, `template/src/lib/{% if sign_in %}auth.ts{% endif %}.jinja`, `template/src/{% if database %}db{% endif %}/schema.ts.jinja`, `template/src/app/(app)/layout.tsx.jinja`, the template's sign-in page, the template's connect routes, `packages/connections/src/index.ts` (`ConnectResult` gains `"acting"`)
- Test: `packages/auth/test/stack.test.ts`, `packages/auth/test/assume-doctor.test.ts`, `packages/auth/test/without-mail-route.test.ts`, `packages/stack/test/copier-tasks.test.ts` and the example tests as they pin files

**Interfaces:**
- Consumes: Tasks 4 and 6.
- Produces: `src/lib/assume.ts` in the app: `import type { AssumeConfig } from "@wwchen/stack-auth"; export const assume: AssumeConfig = <resolved JSON>;`, written by `stack sync` from `resolveAssume(settings.assume)`; the template's `auth.ts` imports it (`./assume.ts`) and passes `assume`, and passes `assumeEvent` in `tables`. New actions in `actions.ts`: `impersonate(form)` (field `email`), `viewAsUser()`, `stopActing()`, `signInWithoutMail(form)` (fields `email`, `secret`, `next`); each redirects (`/` after start or stop; the link after mail-free sign-in; `/sign-in?failed=<code>&next=…` on refusal). Route `POST /api/auth/without-mail`: JSON `{ email, next? }`, header `x-preview-sign-in-secret`; 303 to the link; 404 for every refusal and wherever `auth.withoutMail()` is false. Components `AssumeBanner()`, `AssumePicker()`, `SignInWithoutMail({ next })`, server components built on `@wwchen/stack-fe`'s `Button`, rendering nothing where nothing applies. Doctor checks (`assume/doctor.ts`, loaded lazily): error when `PREVIEW_SIGN_IN_SECRET` targets Production; error when the resolved `signInWithoutMail.preview` is `"secret"` and no `PREVIEW_SIGN_IN_SECRET` targets Preview; warning when it is `true`.

- [ ] **Step 1: Write the failing tests.** `stack.test.ts`: `writes the resolved settings` (the owned `src/lib/assume.ts` render equals the defaults for no settings and carries `impersonate.production: false` when set); `refuses signInWithoutMail.production in stack.config.ts`. `assume-doctor.test.ts`: the three checks (with `truncated` silent, as `productionKeyCheck` in connections). `without-mail-route.test.ts`: `keeps next on this site` (`next: "https://evil.example"` → the link's callback is `/`); `404 in production`; `303 to the link in development`. Template: the example's `src/lib/assume.ts` exists after `pnpm example`, and basic's layout renders the banner and picker.
- [ ] **Step 2: Run** `pnpm --dir packages/auth exec vitest run test/stack.test.ts test/assume-doctor.test.ts test/without-mail-route.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the settings, owned files, render, doctor checks, actions, components, agent rules (an app's route handler that writes on a GET, or skips `gate()`, checks `session.acting`; a see-only server action that reads the session throws `ReadOnlySessionError`), and the template: `schema.ts.jinja` exports `assumeEvent`; `auth.ts.jinja` passes `assume` and `assumeEvent`; the `(app)` layout places `AssumeBanner` above the header and `AssumePicker` in it; the sign-in page places `SignInWithoutMail`; the connect start and callback routes redirect to `next` with `?connection=<provider>&result=acting` while `session.acting` is set.
- [ ] **Step 4: Run** `pnpm example && pnpm lint && pnpm typecheck && pnpm test`. Expected: all pass.
- [ ] **Step 5: Commit** `feat(auth): assume settings in stack.config.ts, its owned files and doctor checks`.

### Task 8: The upgrade step for existing apps

**Files:**
- Create: `packages/upgrade/src/release-0-14/index.ts`, `packages/upgrade/src/release-0-14/schema.ts`, `packages/upgrade/src/release-0-14/auth.ts`, fixtures under `packages/upgrade/test/fixtures/release-0-14/`
- Modify: `packages/upgrade/src/index.ts` (wire after 0.13), `packages/upgrade/README.md`
- Test: `packages/upgrade/test/release-0-14.test.ts`

**Interfaces:**
- Consumes: the `editFile` release group and `Todo` lines as `release-0-13/env.ts` uses them.
- Produces: `schemaAssumeEdit`: in a file that destructures `authTables()` from `@wwchen/stack-auth/better-auth`, adds `assumeEvent` to the names. `authAssumeEdit`: in a file that calls `createAuth` from `@wwchen/stack-auth`, adds `assume` (imported as `import { assume } from "./assume.ts"`, relative to the file, as the template writes it) to its options, and `assumeEvent` to `betterAuthProvider`'s `tables` object when that object lists the four tables by name. Each is a no-op on an app already moved; whatever it cannot read is a `<file>:<line>: <what to do>` line.

- [ ] **Step 1: Write the failing tests** with fixtures `template-0-13` (the 0.13 template's `schema.ts` and `auth.ts`, expected outputs beside them): `adds assumeEvent and assume`; `changes nothing on a second run`; `says what to do with a tables object it cannot read` (a spread `tables: { ...rest }`); `leaves an app without sign-in alone`.
- [ ] **Step 2: Run** `pnpm --dir packages/upgrade exec vitest run test/release-0-14.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the edits and wire them into `index.ts`'s release group; update the header comment's list of steps.
- [ ] **Step 4: Run** `pnpm --dir packages/upgrade test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(upgrade): 0.14's step adds the assume table and settings to an app`.

### Task 9: Docs

**Files:**
- Modify: `packages/auth/README.md`, `docs/runbook.md` (§3 `PREVIEW_SIGN_IN_SECRET`; "Signing in on a preview" gains the mail-free form and route; the doctor table's three rows), `docs/upgrading.md` (a 0.14 section: what the upgrade rewrites, the hand edits: banner and picker in the layout, the form on the sign-in page, the connect routes' check)

- [ ] **Step 1: Write** the docs, each section describing what is.
- [ ] **Step 2: Run** `pnpm lint` (wraps, Markdown). Expected: PASS.
- [ ] **Step 3: Commit** `docs: assume roles in the auth README, runbook and upgrading guide`.
