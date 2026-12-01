# bootstrap-stack v1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship `@wwchen/stack` v1 (one npm package with subpath exports and a `stack` CLI), a Copier template, a generated example app, a reusable CI workflow and release automation, so cc-rewards-tracker can move onto it next.

**Architecture:** A pnpm workspace repo: `packages/stack` (the published package, TypeScript compiled to `dist/`), `template/` (Copier), `examples/basic` (generated from the template, consumes the package through `workspace:*`), `.github/workflows` (this repo's CI, the reusable `app-ci.yml`, release). Most package code is extracted from cc-rewards-tracker (`~/code/wwchen/cc-rewards-tracker`, "cc" below); each task names its cc source files. Copy behaviour and tests from cc, generalise configuration, and drop anything cc-specific.

**Tech Stack:** Node 24, pnpm 12.14, TypeScript 6, Next.js 16.4, React 19.3, Better Auth 1.7.29, drizzle-orm 0.45 / drizzle-kit 0.31, pg 8.23, zod 4, Vitest 5, Biome 2.5, PGlite 0.5, Tailwind 4.3, `@lew-ds/lds` 1.2.0 / `@lew-ds/lds-react` 2.0.0 / `@lew-ds/open-icons` 1.1.0, Copier, release-please.

**Spec:** `docs/superpowers/specs/2026-12-01-bootstrap-stack-design.md` (approved 2026-12-01). Read it before starting; this plan implements its "v1 scope" section. `/connections`, the new-failures alert helper, observability/Sentry, and Storybook/Playwright presets are **1.1, not in this plan**.

## Global Constraints

- Package name `@wwchen/stack`, public on npm; repo public on GitHub.
- `engines.node: "24.x"`, `.nvmrc` `24`, `packageManager: "pnpm@12.14.0"`.
- Pinned dependencies (exact): `better-auth@1.7.29`, `pg@8.23.1`, `zod@4.6.7`.
- Peer dependencies (exact): `next@16.4.6`, `react@19.3.1`, `react-dom@19.3.1`, `drizzle-orm@0.45.4`, `@lew-ds/lds@1.2.0`, `@lew-ds/lds-react@2.0.0`, `@lew-ds/open-icons@1.1.0`. Optional peers: `@electric-sql/pglite`, `@electric-sql/pglite-socket`.
- Package code reads `process.env` only inside `src/env/` (and the CLI entry, which passes `process.env` in).
- No `"use server"` module in the package; no Tailwind utility classes in package UI.
- No secrets, deployment domains, or Neon project ids in the repo; `NEON_PROJECT_ID` comes from the environment.
- Every user has an email: required, unique, lower-cased and trimmed. Sign-in never creates users.
- Security rules 1–7 and 9 in the spec apply to every task that touches the area (rule 8 is 1.1).
- Relative imports in package source carry `.ts` (cc's tsconfig: `allowImportingTsExtensions` + `rewriteRelativeImportExtensions`).
- Commit messages: conventional commits (release-please reads them). End each with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **A removed person still holding a session cookie** → their next request is signed out (session rows deleted with the user). Test in Task 6.
2. **The same email typed differently** (`" Will@Example.COM "` vs `will@example.com`) → one user; adding the variant fails as a duplicate; magic-link sign-in with the variant reaches the same user. Test in Task 6.
3. **Production's pooled vs direct host** (`ep-x-pooler…` vs `ep-x…`) → treated as the same endpoint by the dev-database guard and by `stack vercel-build`'s preview backstop. Tests in Tasks 3 and 11.
4. **A production setting present but blank or whitespace** (`RESEND_API_KEY= `) → production startup fails listing it; a dev default never satisfies a production requirement. Test in Task 2.
5. **Template/agent-file updates over an app's own edits** → text outside the `stack` markers is preserved byte-for-byte; a file without markers gets the block appended once (never duplicated); `.gitignore` keeps `!.env.example` as its last line. Test in Task 12.

---

## File structure

```
bootstrap-stack/
  package.json  pnpm-workspace.yaml  .nvmrc  biome.json  .gitignore  README.md
  release-please-config.json  .release-please-manifest.json
  packages/stack/
    package.json  tsconfig.json  tsconfig.build.json  vitest.config.ts  README.md
    configs/tsconfig.next.json  configs/biome.json  configs/vitest.ts
    blocks/AGENTS.md  blocks/CLAUDE.md  blocks/gitignore  blocks/env.example
    src/env/index.ts  src/env/load-env-file.ts  src/env/stack-env.ts
    src/db/index.ts  src/db/target.ts  src/db/explaining-pool.ts  src/db/migration-status.ts
    src/db/testing/index.ts  src/db/testing/isolate.ts  src/db/testing/pglite.ts
    src/http/rate-limit.ts  src/http/client-ip.ts  src/http/guards.ts
    src/mail/index.ts
    src/auth/index.ts  src/auth/types.ts  src/auth/safe-next.ts  src/auth/proxy.ts
    src/auth/better-auth/index.ts  src/auth/better-auth/tables.ts  src/auth/better-auth/users.ts
    src/next/index.ts  src/next/config.ts  src/next/api.ts  src/next/cron.ts  src/next/health.ts
    src/ui/index.tsx  src/ui/theme.ts  src/ui/icons.ts  src/ui/globals.css  src/ui/app.css
    src/cli/index.ts  src/cli/neon.ts  src/cli/vercel-build.ts  src/cli/user-create.ts  src/cli/sync-blocks.ts
    test/**  (one test file per src module, *.test.ts)
  template/  copier.yml  (template files, *.jinja)
  examples/basic/  (generated; committed)
  scripts/check-example.mjs
  .github/workflows/ci.yml  .github/workflows/app-ci.yml  .github/workflows/release.yml
  docs/runbook.md  docs/upgrading.md
```

`package.json` `exports` map (Task 1 creates it, each task fills its entry):
`./env`, `./db`, `./db/testing`, `./db/testing/isolate`, `./mail`, `./auth`, `./auth/better-auth`, `./auth/proxy`, `./next`, `./ui`, `./ui/globals.css`, `./ui/app.css`, `./configs/tsconfig.next.json`, `./configs/biome.json`, `./configs/vitest`, `./blocks/*`; `bin: { "stack": "dist/cli/index.js" }`.

---

### Task 1: Repo skeleton, toolchain and package build

**Files:**
- Create: root `package.json`, `pnpm-workspace.yaml`, `.nvmrc`, `biome.json`, `.gitignore`; `packages/stack/{package.json,tsconfig.json,tsconfig.build.json,vitest.config.ts}`, `packages/stack/src/index.ts` (empty module), `packages/stack/test/toolchain.test.ts`
- Source: cc `pnpm-workspace.yaml` (`allowBuilds`, `minimumReleaseAgeExclude`), cc `tsconfig.json`, cc `biome.json`, cc `tests/unit/toolchain.test.ts`

**Interfaces:**
- Produces: `pnpm -r build` (runs `tsc -p tsconfig.build.json` in the package), `pnpm test` (vitest in the package), `pnpm lint` (`biome ci --error-on-warnings .`). The exports map listed above, with entries pointing at `dist/…` (`types` + `default`).

- [ ] **Step 1: `git init`, add the approved spec and this plan as the first commit** (`docs: design and v1 plan`).
- [ ] **Step 2: Write the failing test** `test/toolchain.test.ts`:

```ts
test("node, pnpm and engines agree", () => {
  expect(readFileSync(".nvmrc", "utf8").trim()).toBe("24");
  expect(rootPkg.packageManager).toBe("pnpm@12.14.0");
  expect(stackPkg.engines.node).toBe("24.x");
});
test("pinned and peer dependencies match the spec exactly", () => {
  expect(stackPkg.dependencies).toEqual({ "better-auth": "1.7.29", pg: "8.23.1", zod: "4.6.7" });
  expect(stackPkg.peerDependencies).toMatchObject({ next: "16.4.6", react: "19.3.1", "react-dom": "19.3.1",
    "drizzle-orm": "0.45.4", "@lew-ds/lds": "1.2.0", "@lew-ds/lds-react": "2.0.0", "@lew-ds/open-icons": "1.1.0" });
});
test("every exports entry points into dist", () => {
  for (const [key, target] of Object.entries(stackPkg.exports)) expect(JSON.stringify(target), key).toMatch(/"\.\/(dist|configs|blocks)\//);
});
```

- [ ] **Step 3: Run** `pnpm --filter @wwchen/stack test` → FAIL (files missing).
- [ ] **Step 4: Create the files.** Root workspace lists `packages/*` and `examples/*`. tsconfig copies cc's compiler options (`target ES2023`, `moduleResolution bundler`, `strict`, `.ts` import extensions, `jsx: react-jsx`); `tsconfig.build.json` emits `dist/` with declarations, excludes `test/`. `.gitignore`: `node_modules`, `dist`, `.env*`, `*.log`, and `!.env.example` as the last line.
- [ ] **Step 5: Run** `pnpm install && pnpm -r build && pnpm test && pnpm lint` → all PASS.
- [ ] **Step 6: Commit** `chore: workspace, toolchain and package skeleton`.

---

### Task 2: `/env` — environment validation and `.env` loading

**Files:**
- Create: `src/env/index.ts`, `src/env/load-env-file.ts`, `src/env/stack-env.ts`; Test: `test/env.test.ts`, `test/load-env-file.test.ts`
- Source: cc `src/lib/env.ts`, `src/lib/load-env.ts`; roadtrip `apps/web/src/server/config.ts` (`ConfigError`, all-or-none groups, `*_FILE`)

**Interfaces:**
- Produces:
  - `class ConfigError extends Error { problems: { variable: string; problem: string }[] }`
  - `defineEnv<S extends z.ZodRawShape>(spec: { schema: S; productionRequired?: (keyof S)[]; groups?: Record<string, (keyof S)[]> }, source?: Record<string, string | undefined>): z.infer<z.ZodObject<S>>`. Blank values count as absent; `*_FILE` variants are read when the plain name is unset (error if both set); production requirements are checked against the raw `source`, never defaults; validation is skipped (with placeholder `DATABASE_URL`) when `NEXT_PHASE === "phase-production-build"` or `SKIP_ENV_VALIDATION === "1"`; throws one `ConfigError` listing every problem.
  - `stackEnvSchema` (zod shape) and `stackEnv(source?)` for the shared variables: `NODE_ENV`, `APP_URL` (in preview derived from `VERCEL_BRANCH_URL`, then `VERCEL_URL`), `DATABASE_URL`, `DATABASE_URL_UNPOOLED`, `PRODUCTION_DATABASE_HOST`, `BETTER_AUTH_SECRET`, `RESEND_API_KEY`, `EMAIL_FROM`, `MAGIC_LINK_SINK_PATH` (default `.magic-links.log`), `CRON_SECRET`, `HEALTH_TOKEN`, `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` (group `google`, both or neither), `TRUSTED_PROXY_HOPS` (default 0), `AUTH_RATE_LIMIT_PER_HOUR`, `LOG_LEVEL`. Production-required: `APP_URL`, `DATABASE_URL`, `BETTER_AUTH_SECRET`, `RESEND_API_KEY`, `EMAIL_FROM`.
  - `loadEnvFile(path?: string, target = process.env): void`: never overrides existing keys; throws only when an explicit `ENV_FILE` is missing.

- [ ] **Step 1: Write failing tests** (port cc's env tests, plus):

```ts
test("blank production secret is reported, not defaulted", () => {
  expect(() => stackEnv({ NODE_ENV: "production", ...validProd, RESEND_API_KEY: "   " }))
    .toThrow(expect.objectContaining({ problems: expect.arrayContaining([expect.objectContaining({ variable: "RESEND_API_KEY" })]) }));
});
test("lists every bad variable at once", () => { /* two missing → problems.length === 2 */ });
test("google group is all-or-none", () => { /* only GOOGLE_CLIENT_ID → ConfigError on group google */ });
test("X_FILE is read when X is unset; both set is an error", () => { /* tmp file */ });
test("build phase skips validation and supplies a placeholder DATABASE_URL", () => {});
test("preview APP_URL prefers VERCEL_BRANCH_URL", () => {});
test("loadEnvFile never overrides an existing variable", () => {});
```

- [ ] **Step 2: Run** `pnpm --filter @wwchen/stack test env` → FAIL.
- [ ] **Step 3: Implement** the three files from cc's code, generalised to `defineEnv`.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(env): validated environment and .env loading`.

---

### Task 3: `/db` — client, dev-database guard, migration status

**Files:**
- Create: `src/db/index.ts`, `src/db/target.ts`, `src/db/explaining-pool.ts`, `src/db/migration-status.ts`; Test: `test/db-target.test.ts`, `test/db-client.test.ts`, `test/migration-status.test.ts`
- Source: cc `src/db/client.ts`, `src/lib/db-target.ts`, `src/db/explaining-pool.ts`, `src/app/api/health/route.ts` (migration comparison)

**Interfaces:**
- Produces:
  - `createDb<S extends Record<string, unknown>>(opts: { url: string; schema: S; pglite?: boolean; max?: number }): { db: NodePgDatabase<S>; pool: Pool }` (pooled URL; `attachDatabasePool`; pool `error` listener; `max` 5, or 1 with PGlite; idle 10 s, or 100 ms with PGlite).
  - `isLoopbackUrl(url?: string): boolean`, `endpointOf(hostOrUrl: string): string` (strips `-pooler`), `assertDevDatabase(url: string | undefined, opts: DatabaseTargetOptions): void` — exact cc semantics.
  - `class ExplainingPool extends Pool`, `PGLITE_HINT`: the spec's "retrying pool for PGlite". Retries a refused connect for 5 s, then fails with the hint (cc semantics).
  - `migrationStatus(db: NodePgDatabase<any>, migrationsFolder: string): Promise<"current" | "pending" | "unknown">`.

- [ ] **Step 1: Write failing tests** (port cc's db-target tests, plus):

```ts
test("pooled and direct hosts of production are the same endpoint", () => {
  expect(endpointOf("ep-cool-1-pooler.us-east-1.aws.neon.tech")).toBe(endpointOf("postgres://u:p@ep-cool-1.us-east-1.aws.neon.tech/db"));
  expect(() => assertDevDatabase("postgres://u:p@ep-cool-1-pooler.us-east-1.aws.neon.tech/db",
    { nodeEnv: "development", allowRemote: undefined, envFile: undefined, productionHost: "ep-cool-1.us-east-1.aws.neon.tech" })).toThrow(/production/);
});
test("error names the host, never the password", () => { /* message excludes "p@ss" */ });
test("migrationStatus: pending when a migration file is unapplied, current when all applied, unknown when the table is missing", async () => { /* PGlite */ });
```

- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(db): pooled client, dev-database guard, migration status`.

---

### Task 4: `/db/testing` — throwaway databases for app tests

**Files:**
- Create: `src/db/testing/index.ts`, `src/db/testing/isolate.ts`, `src/db/testing/pglite.ts`; Test: `test/db-testing.test.ts`
- Source: cc `tests/helpers/db.ts`, `tests/isolate-database.ts`, `scripts/lib/pglite.ts`

**Interfaces:**
- Consumes: `createDb`, `ExplainingPool` (Task 3).
- Produces:
  - `startTestDatabase<S>(opts: { schema: S; migrationsFolder: string }): Promise<{ db: NodePgDatabase<S>; url: string; stop(): Promise<void> }>`. Uses in-process PGlite (served over the wire, one connection) by default, or a fresh `t_<hex>` database on `TEST_DATABASE_URL`. Migrates with `drizzle-orm/node-postgres/migrator`.
  - `@wwchen/stack/db/testing/isolate`: a side-effect module for a Vitest `setupFiles` entry. It sets `DATABASE_URL` to an unusable placeholder before anything loads `.env`.
  - `startPgliteServer(opts: { port: number }): Promise<{ url: string; stop(): Promise<void> }>`.

- [ ] **Step 1: Failing tests:** two test databases in one file are independent (a row inserted in one isn't visible in the other); the migrated table exists; `url !== process.env.DATABASE_URL` once `isolate` is imported.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(db): throwaway test databases`.

---

### Task 5: `/mail` — Resend sender and dev sink

**Files:**
- Create: `src/mail/index.ts`; Test: `test/mail.test.ts`
- Source: cc `src/lib/mail.ts`, `tests/e2e/support/magic-link.ts`

**Interfaces:**
- Produces:
  - `type Mail = { to: string; subject: string; text: string }`.
  - `type Mailer = { send(m: Mail): Promise<void> }`.
  - `createMailer(opts: { mode: "resend"; apiKey: string; from: string; fetch?: typeof fetch } | { mode: "sink"; sinkPath: string }): Mailer`. Resend mode does one `POST https://api.resend.com/emails` with a 10 s timeout, and throws with email addresses redacted from Resend's error. Sink mode appends the first URL in `text` as a line to `sinkPath`.
  - `mailerFromEnv(env: { NODE_ENV; RESEND_API_KEY?; EMAIL_FROM?; MAGIC_LINK_SINK_PATH }): Mailer`. Production uses Resend; everything else uses the sink.
  - `waitForMagicLink(sinkPath: string, afterLine: number, timeoutMs = 10_000): Promise<string>`.

- [ ] **Step 1: Failing tests:** the Resend body is `{ from, to, subject, text }` with a `Bearer` auth header; a 403 refusal throws without the recipient address; sink mode writes only the URL line; `waitForMagicLink` returns the first line after `afterLine` and rejects on timeout.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5: Commit** `feat(mail): Resend sender with dev sink`.

---

### Task 6: `/auth/better-auth` — self-hosted provider, tables, invite-only users

**Files:**
- Create: `src/auth/better-auth/index.ts`, `src/auth/better-auth/tables.ts`, `src/auth/better-auth/users.ts`; Test: `test/better-auth.test.ts`, `test/users.test.ts`
- Source: cc `src/lib/auth-instance.ts`, `src/db/schema.ts` (the `user`/`session`/`account`/`verification` tables), `src/server/users/admin.ts`, `scripts/create-user.ts`, and the tests for each

**Interfaces:**
- Consumes: `Mailer` (Task 5); `AuthProvider`, `AppUser`, `Role`, `AuthResult` types (defined here in `src/auth/types.ts` and re-exported by Task 7).
- Produces:
  - `authTables(opts?: { userTable?: string }): { appUser; session; account; verification }`. These are Drizzle `pgTable`s. The user table is named `app_user` by default (cc passes `"user"`). Its columns are cc's `user` columns plus `role text not null default 'user'`; ids are uuid.
  - `betterAuthProvider(opts: { db: NodePgDatabase<any>; tables: ReturnType<typeof authTables>; baseURL: string; secret: string; mailer: Mailer; google?: { clientId: string; clientSecret: string }; rateLimit?: boolean; magicLinkTtlSeconds?: number /* 900 */ }): AuthProvider`. It configures:
    - magic link: `disableSignUp`, `storeToken: "hashed"`, and anti-enumeration (unknown address → no mail, same result);
    - Google: `disableImplicitSignUp`, `disableSignUp`, and the `validateUserInfo` backstop from cc;
    - `user.modelName` mapped to the user table, and `role` as an additional field with `input: false`;
    - database sessions with `expiresIn` 30 d and `updateAge` 1 d;
    - cookies `httpOnly`, `sameSite: "lax"`, and `secure` when `baseURL` is https;
    - no generic OAuth plugin and no `emailAndPassword` (cc's password feature stays in cc).
  - `AuthProvider["users"]`:
    - `add(email: string, role?: Role): Promise<AppUser>` normalises the email (trim and lower-case) and throws `DuplicateUserError`;
    - `remove(userId: string): Promise<void>` deletes the user, sessions and accounts in one transaction;
    - `setRole(userId: string, role: Role): Promise<void>`;
    - `list(): Promise<AppUser[]>`;
    - `remove` and `setRole` throw `LastAdminError` rather than leave zero admins.

- [ ] **Step 1: Failing tests** (port cc's auth and admin tests onto `startTestDatabase`, plus Review Focus 1 and 2):

```ts
test("removed user's existing session stops working", async () => {
  const user = await provider.users.add("sam@example.com");
  const cookie = await signInByMagicLink(provider, sink, "sam@example.com"); // helper: request, read sink, visit link
  expect(await provider.getSession(headersWith(cookie))).not.toBeNull();
  await provider.users.remove(user.id);
  expect(await provider.getSession(headersWith(cookie))).toBeNull();
});
test("email is normalised; variants are the same person", async () => {
  await provider.users.add(" Will@Example.COM ");
  await expect(provider.users.add("will@example.com")).rejects.toBeInstanceOf(DuplicateUserError);
  const cookie = await signInByMagicLink(provider, sink, "WILL@example.com");
  expect((await provider.getSession(headersWith(cookie)))?.user.email).toBe("will@example.com");
});
test("magic link for an unknown address sends nothing and returns ok", async () => {});
test("Google sign-in for an unknown email creates no user", async () => { /* stub google token exchange as cc does */ });
test("the last admin cannot be removed or demoted", async () => {});
test("custom user table name is honoured", async () => { /* authTables({ userTable: "user" }) */ });
```

- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement**, carrying cc's comments about the 1.7.6 `requestSignUp` bypass.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(auth): self-hosted Better Auth provider with invite-only users`.

---

### Task 7: `/auth` — provider-agnostic API, sign-in functions, proxy

**Files:**
- Create: `src/auth/index.ts`, `src/auth/types.ts`, `src/auth/safe-next.ts`, `src/auth/proxy.ts`, `src/http/rate-limit.ts`, `src/http/client-ip.ts`; Test: `test/auth.test.ts`, `test/safe-next.test.ts`, `test/proxy.test.ts`, `test/rate-limit.test.ts`
- Source: cc `src/lib/auth.ts`, `src/lib/auth-sign-in.ts`, `src/proxy.ts`, `src/lib/request-guard.ts`, the sign-in page's `safeNext`; roadtrip `authPort.ts` (`AuthResult` codes)

**Interfaces:**
- Consumes: `betterAuthProvider` (Task 6).
- Produces:
  - Types:
    - `type Role = "admin" | "user"`
    - `type AppUser = { id: string; email: string; name: string | null; role: Role; createdAt: Date }`
    - `type Session = { user: AppUser; expiresAt: Date }`
    - `type AuthErrorCode = "invalid_email" | "rate_limited" | "unavailable"`
    - `type AuthResult = { ok: true; redirect?: string } | { ok: false; code: AuthErrorCode }`
    - `interface AuthProvider`, exactly as in the spec's "Auth design" section, with `getSession` returning `Session | null`.
  - `createAuth(opts: { provider: AuthProvider; rateLimitPerHour?: number; trustedProxyHops?: number }): StackAuth`, where `StackAuth` has:
    - `getSession(): Promise<Session | null>` (reads `next/headers`);
    - `requireSession(nextPath = "/"): Promise<Session>` (redirects to `/sign-in?next=`);
    - `requireAdmin(): Promise<Session>` (calls `notFound()` for non-admins);
    - `requestMagicLink(input: { email: string; next?: string }): Promise<AuthResult>` (rate-limited per client IP);
    - `startGoogleSignIn(next?: string): Promise<AuthResult>`;
    - `signOut(): Promise<void>`;
    - `handler(req: Request): Promise<Response>`, which returns 404 for any `/api/auth/sign-in/email` path;
    - `users`.

    These are plain async functions; the app wraps them in `"use server"`.
  - `safeNext(raw: unknown, fallback = "/"): string`: same-site relative paths only.
  - `sessionProxy(opts?: { signInPath?: string; publicPaths?: string[] }): (req: NextRequest) => NextResponse` and `proxyMatcher` (excludes `api/`, `sign-in`, `_next`, static files). It checks for the presence of either Better Auth session cookie.
  - `clientIp(headers: Headers, hops: number): string | null`, `rateLimit(input: RateLimitInput): Response | null`: cc semantics.

- [ ] **Step 1: Failing tests:**
  - `safeNext` rejects `//evil.com`, `https://evil.com`, `/\\evil.com` and `javascript:`, and keeps `/cards?x=1`;
  - the proxy redirects a cookieless `/dashboard` to `/sign-in?next=%2Fdashboard`, passes `/api/x` and `/sign-in`, and passes a request carrying `__Secure-better-auth.session_token`;
  - `handler` 404s `/api/auth/sign-in/email`;
  - `requestMagicLink` returns `{ ok: false, code: "rate_limited" }` after the hourly budget;
  - `clientIp` takes the Nth-from-last `X-Forwarded-For` hop.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5: Commit** `feat(auth): provider-agnostic auth API, sign-in functions and proxy`.

---

### Task 8: `/next` — `withStack()` config, API wrapper, cron and health routes

**Files:**
- Create: `src/next/index.ts`, `src/next/config.ts`, `src/next/api.ts`, `src/next/cron.ts`, `src/next/health.ts`, `src/http/guards.ts`; Test: `test/next-config.test.ts`, `test/api.test.ts`, `test/cron.test.ts`, `test/health.test.ts`
- Source: cc `next.config.ts` (headers and CSP with its comments), `src/lib/api/handler.ts`, `src/app/api/cron/materialise/route.ts`, `src/app/api/health/route.ts`; roadtrip `mapper/http/sameOrigin.ts`; ifttt `api/sync.js` key split

**Interfaces:**
- Consumes: `StackAuth` (Task 7), `migrationStatus` (Task 3).
- Produces:
  - `withStack(appConfig?: NextConfig, opts?: { isProduction?: boolean; cspConnectSrc?: string[] }): NextConfig`. Merges in:
    - `poweredByHeader: false` and `reactStrictMode`;
    - the security headers;
    - the CSP in production only;
    - the app's own `headers()` after the stack's;
    - `outputFileTracingIncludes` for `./drizzle/**` on the health route, so the migration check can read the migrations folder in a deployment.
  - `apiHandler(opts: { auth: StackAuth; label: string; admin?: boolean }, fn: (req: Request, ctx: unknown, session: Session) => Promise<Response>)`. Its rules:
    - no session → 401 JSON;
    - a non-admin calling an admin route → 404;
    - a mutation must be `content-type: application/json` (otherwise 415) and same-origin (otherwise 403);
    - errors map to the `{ error: { code, message } }` envelope.
  - `cronRoute(fn: (req: Request) => Promise<unknown>, opts: { secret: string | undefined }): (req: Request) => Promise<Response>`:
    - bearer comparison with `timingSafeEqual` after a length check;
    - refuses everything when `secret` is unset, logging a warning on refusal;
    - responses are JSON counts only.
  - `healthRoute(opts: { db?: NodePgDatabase<any>; migrationsFolder?: string; token?: string })`:
    - always answers 200, and without a token never touches the database;
    - with `Authorization: Bearer <token>`, reports `db` and `migrations`.

- [ ] **Step 1: Failing tests:**
  - **CSP:** present only when `isProduction`, and the app's extra header is kept; `outputFileTracingIncludes` names `./drizzle/**`.
  - **API wrapper:** 401 with no session; 404 for a non-admin on an admin route; 415 for a form POST; 403 for a cross-origin POST.
  - **Cron:** 401 with no secret configured even when the header matches `Bearer undefined`; 401 for a wrong secret; 200 with the right one; the response contains no keys beyond what `fn` returned.
  - **Health:** with no token, the db spy is never called; with the token it reports `pending`.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5: Commit** `feat(next): config, API wrapper, cron and health routes`.

---

### Task 9: `/ui` — lew-ds wiring

**Files:**
- Create: `src/ui/index.tsx`, `src/ui/theme.ts`, `src/ui/icons.ts`, `src/ui/globals.css`, `src/ui/app.css`; Test: `test/ui.test.tsx`, `test/icons.test.ts`
- Source: cc `src/components/ui/lds.tsx`, `src/lib/lds-theme.ts`, `src/lib/theme.ts`, `src/app/globals.css` (layer order and `@theme inline` mapping only; drop the meter, row and art tokens), `src/styles/lds/app.css`, `tests/unit/lds-icons.test.ts`

**Interfaces:**
- Produces:
  - Everything from `@lew-ds/lds-react`, with `Button`, `IconButton`, `Link` and `Row` overridden to render `next/link` (`Link` only when `href` is set).
  - `type Theme = "light" | "dark"`, `THEME_COOKIE = "theme"`, `htmlClassName(theme: Theme, extra?: string): string` (returns `theme-product mode-${theme}`, plus `extra`), `resolveTheme(): Promise<Theme>` (cookie, default `"light"`).
  - `StackRoot(props: { icons: readonly string[]; children: ReactNode })`: renders the inline `IconSprite` (the app icons; LDS adds its component icons) before `children`. The layout puts it inside `<body>`.
  - `checkIcons(opts: { srcDir: string; appIcons: readonly string[] }): { unknown: string[]; unused: string[]; notInOpenIcons: string[] }`. It scans `.tsx` for `icon`, `iconStart`, `iconEnd`, and `name` on `<Icon>`.
  - **Changed during build (ruling R18):** the app's `src/app/globals.css` imports `@wwchen/stack/ui/globals.css` first, then `tailwindcss`; `next build` of the example is the Tailwind-compile check.
  - `@wwchen/stack/ui/globals.css`: the layer order, the lew-ds imports in `layer(lds)`, the `theme-product` theme, `app.css`, `@custom-variant dark`, and `@theme inline` tokens (`--color-bg`, `--color-fg`, `--color-fg-subdued`, `--color-border`, `--text-copy`, `--text-headline`, `--spacing`, `--radius-card`, `--shadow-panel`).

- [ ] **Step 1: Failing tests:**
  - `renderToStaticMarkup(<Button href="/x">Go</Button>)` contains `href="/x"`;
  - `htmlClassName("dark", "font-x")` returns `"theme-product mode-dark font-x"`;
  - `StackRoot` with `icons={["plus"]}` renders an inline `<svg>` sprite containing `id="plus"` before its children;
  - `checkIcons` reports an unknown glyph, an unused app icon, and a name missing from `@lew-ds/open-icons/names.json`;
  - `globals.css` contains `@layer theme, base, lds, components, utilities;` and none of cc's app-specific tokens (`--meter`, `--row-`).
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5: Commit** `feat(ui): lew-ds wiring, theme and icon checks`.

---

### Task 10: Shared configs — tsconfig, Biome, Vitest preset

**Files:**
- Create: `configs/tsconfig.next.json`, `configs/biome.json`, `configs/vitest.ts`; Test: `test/configs.test.ts`
- Source: cc `tsconfig.json`, `biome.json`, `vitest.config.ts`

**Interfaces:**
- Produces:
  - `configs/tsconfig.next.json`: cc's compiler options plus the `next` plugin and `paths: { "@/*": ["./src/*"] }`.
    **Changed during build (rulings R21, R21'):** a relative `paths` target resolves against the config that declares it, so the shared file uses `"${configDir}/src/*"` (TypeScript 5.5+); Turbopack does not support `${configDir}`, so the template's own `tsconfig.json` declares `paths` itself.
  - `configs/biome.json`: cc's formatter and linter settings, ignoring `.next`, `drizzle`, `dist` and `coverage`.
  - `stackVitestConfig(overrides?: UserConfig): UserConfig`, built from cc's settings:
    - node environment, `pool: "forks"`, 60 s timeouts;
    - `TZ=UTC`;
    - setup files `@wwchen/stack/db/testing/isolate`;
    - a fixed test-only `BETTER_AUTH_SECRET`.

- [ ] **Step 1: Failing test:** a fixture project under `test/fixtures/consumer` extends both JSON configs (tsc `--showConfig` includes the `next` plugin; `biome check` runs clean on a fixture file), and `stackVitestConfig().test.setupFiles` contains the isolate module.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5: Commit** `feat(configs): shared tsconfig, biome and vitest preset`.

---

### Task 11: CLI — `stack` (Neon branches, build, users)

**Files:**
- Create: `src/cli/index.ts`, `src/cli/neon.ts`, `src/cli/vercel-build.ts`, `src/cli/user-create.ts`; Test: `test/cli-neon.test.ts`, `test/vercel-build.test.ts`, `test/user-create.test.ts`
- Source: cc `scripts/lib/neon-dev.ts`, `scripts/with-neon.ts`, `scripts/dev-setup.ts`, `scripts/vercel-build.ts`, `scripts/create-user.ts`

**Changed during build (ruling R23):** `stack neon seed` builds `seed-next`, cleans/migrates/seeds it, then swaps it in for `seed`; it deletes `seed-next` on failure and refuses (listing them) when `seed` has child branches. **Changed during build (ruling R16'):** `next/headers.js` and `next/server.js` keep the `.js` suffix; `next/navigation` is imported bare and lazily (its `.js` file is Next's client module and the bundler picks the server variant; the CLI never reaches it). **Changed during build (ruling R25):** pins are `better-auth@1.7.29`, `next@16.4.6` and `@vercel/functions@3.12.0` (security; see the spec).

**Decision (refines the spec's preview fallback):** a build step cannot change the `DATABASE_URL` a preview deployment uses at runtime, so v1 uses **one shared `preview` branch** cut from `seed`. Its URL is set once as a Preview-scoped Vercel env var. `stack vercel-build` migrates it, and `stack neon reset-preview` re-cuts it from `seed`. Per-PR preview branches parented on `seed` are a later improvement once the Neon–Vercel integration's parent-branch support is confirmed. `docs/runbook.md` (Task 14) records this.

**Interfaces:**
- Consumes: `assertDevDatabase`, `endpointOf` (Task 3), `loadEnvFile` (Task 2), the app's auth module (`user:create` imports `src/lib/auth.ts` from `cwd`).
- Produces (commands):
  - `stack with-neon <cmd…>`: needs `NEON_PROJECT_ID`. It injects `DATABASE_URL`, `DATABASE_URL_UNPOOLED` and `PRODUCTION_DATABASE_HOST` for branch `dev/<os-user>` (overridable with `NEON_DEV_BRANCH`). It refuses the default branch, and stands aside when `DATABASE_URL` or `ENV_FILE` is already set.
  - `stack dev-setup`: creates `dev/<user>` from `seed` (not production) if it's missing, then runs `drizzle-kit migrate`.
  - `stack neon seed`: (re)creates branch `seed`.
    - It tries `neon branches create --schema-only` with production as parent. If that's unsupported, it creates a normal branch, then truncates every `public` table.
    - Then it migrates, and runs the app's `db/seed.ts` (`export default async function seed(db): Promise<void>`).
  - `stack neon reset-preview`: (re)creates branch `preview` from `seed` and prints its pooled URL for the Preview env var.
  - `stack vercel-build`:
    - `VERCEL_ENV=production`: migrate, then `next build`;
    - `preview`: refuse if `endpointOf(DATABASE_URL)` equals `endpointOf(PRODUCTION_DATABASE_HOST)`, otherwise migrate, then build;
    - anything else: build only.
  - `stack user:create <email> [--admin]`: calls `auth.users.add`.
  - `runCli(argv: string[], deps: { env; exec(cmd, args): Promise<{ stdout: string; code: number }>; cwd: string }): Promise<number>` is the testable entry; `src/cli/index.ts` calls it with real dependencies.

- [ ] **Step 1: Failing tests** (inject a fake `exec`):
  - **with-neon:** without `NEON_PROJECT_ID`, exits non-zero with a message naming it; it refuses when the resolved branch is the default; it never passes production's host as `DATABASE_URL`.
  - **dev-setup:** creates the dev branch with `--parent seed`.
  - **vercel-build:** a preview whose `DATABASE_URL` is production's *pooled* host while `PRODUCTION_DATABASE_HOST` is the *direct* host refuses (Review Focus 3); production migrates before build; an unknown env builds without migrating.
  - **neon seed:** falls back to truncate when `--schema-only` exits non-zero.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5: Commit** `feat(cli): neon branches, vercel build and user creation`.

---

### Task 12: Marked blocks — `stack sync-blocks`

**Files:**
- Create: `src/cli/sync-blocks.ts`, `blocks/AGENTS.md`, `blocks/CLAUDE.md`, `blocks/gitignore`, `blocks/env.example`; Test: `test/sync-blocks.test.ts`
- Source: cc `AGENTS.md`/`CLAUDE.md` (generic sections only: commands, gate, Next agent rules, design-system rules, database rules), cc `.env.example` (shared variable names only), the spec's security rules

**Interfaces:**
- Produces:
  - `syncBlocks(cwd: string, opts?: { check?: boolean }): Promise<{ changed: string[] }>`. Each target has a block file and a marker style:
    - `AGENTS.md` and `CLAUDE.md`: `<!-- BEGIN:stack -->` / `<!-- END:stack -->`;
    - `.gitignore` and `.env.example`: `# BEGIN:stack` / `# END:stack`.
  - Behaviour:
    - It replaces only the text between the markers.
    - If a file has no markers, it appends the block once.
    - For `.gitignore`, the block ends with `!.env.example` and stays the file's last block.
    - It is idempotent.
    - With `check: true`, it changes nothing and the CLI exits 1 when anything is stale.
  - CLI: `stack sync-blocks [--check]`.

- [ ] **Step 1: Failing tests** (Review Focus 5):

```ts
test("text outside markers is preserved byte-for-byte", async () => {
  write("AGENTS.md", "# App\nmine\n<!-- BEGIN:stack -->\nold\n<!-- END:stack -->\nafter ✓\n");
  await syncBlocks(dir);
  const out = read("AGENTS.md");
  expect(out.startsWith("# App\nmine\n<!-- BEGIN:stack -->\n")).toBe(true);
  expect(out.endsWith("<!-- END:stack -->\nafter ✓\n")).toBe(true);
});
test("missing markers → block appended once; second run changes nothing", async () => {});
test(".gitignore keeps !.env.example as its last line", async () => {});
test("--check reports stale files without writing", async () => {});
```

- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5: Commit** `feat(cli): sync stack-owned blocks in agent and env files`.

---

### Task 13: Copier template and `examples/basic`

**Files:**
- Create: `template/copier.yml`, the template tree (`template/{{ app_slug }}/…` or `_subdirectory: template/app`), `examples/basic/**` (generated), `scripts/check-example.mjs`; Test: `examples/basic/test/*.test.ts`
- Source: cc `src/app/layout.tsx`, `src/app/(auth)/sign-in/page.tsx`, `vercel.json`, `.claude/rules/ui.md` and `database.md` (generic parts), `.claude/launch.json`

**Interfaces:**
- Consumes: every package subpath, `stack sync-blocks` (Task 12), the configs (Task 10).
- Produces:
  - **Copier questions:** `app_name`, `app_slug`, `google_sign_in` (bool, default false), `cron_route` (bool, default true), `stack_version` (default: this release; `workspace:*` for the example).
  - **Stack-owned files** (rewritten on update):
    - `next.config.ts` (`export default withStack(appConfig)`, importing `./next.config.app.ts`);
    - `src/proxy.ts` (`sessionProxy()`);
    - `src/app/api/auth/[...all]/route.ts`;
    - `src/app/(auth)/actions.ts` (`"use server"` wrappers around `auth.requestMagicLink`, `auth.startGoogleSignIn` and `auth.signOut`);
    - `src/app/api/health/route.ts`;
    - `src/app/api/cron/[job]/route.ts` (when `cron_route`);
    - ~~`vercel.json`~~ **Changed during build (ruling R27): scaffold-once**, listed under `_skip_if_exists` (an app owns its crons) (`installCommand`: `npm install -g pnpm@12.14.0 && pnpm install --frozen-lockfile`; `buildCommand`: `pnpm exec stack vercel-build`);
    - `.github/workflows/ci.yml` and `copier-update.yml`;
    - `renovate.json`;
    - `.claude/rules/stack-ui.md` and `stack-database.md`.
  - **Scaffold once** (`_skip_if_exists`):
    - `src/app/layout.tsx` (`<html className={htmlClassName(await resolveTheme(), inter.variable)}>` with `<body><StackRoot icons={APP_ICONS}>…</StackRoot></body>`);
    - `src/app/globals.css` (imports `@wwchen/stack/ui/globals.css`);
    - `src/app/(auth)/sign-in/page.tsx`;
    - `src/app/(app)/layout.tsx` (`requireSession`);
    - `src/app/(app)/page.tsx`;
    - `src/lib/{env,db,auth,mail}.ts`;
    - `src/components/app-icons.ts`;
    - `src/db/schema.ts` (re-exports `authTables()`);
    - `db/seed.ts`;
    - `next.config.app.ts`;
    - `AGENTS.md`, `CLAUDE.md`, `.gitignore`, `.env.example` (their blocks are filled by `_tasks`);
    - `drizzle.config.ts`;
    - `package.json`;
    - `tsconfig.json`, `biome.json`, `vitest.config.ts` (each extends the package configs).
  - **`_tasks`:** `pnpm install`, `pnpm exec stack sync-blocks`.
  - **`scripts/check-example.mjs`:** runs `uvx copier copy --defaults --data stack_version=workspace:* template <tmp>`, then diffs `<tmp>` against `examples/basic`, ignoring `node_modules`, `.next` and the lockfile. Exits 1 on any difference.

- [ ] **Step 1: Write the example's failing tests** `examples/basic/test/routes.test.ts`:
  - `GET /api/health` without a token returns 200 `{ ok: true }` and doesn't touch the database;
  - the cron route returns 401 when `CRON_SECRET` is unset;
  - the sign-in action for an unknown email returns ok, writes nothing to the sink, and creates no user (PGlite via `startTestDatabase`);
  - `stack sync-blocks --check` exits 0.
- [ ] **Step 2: Generate** `examples/basic` with Copier; **run** `pnpm --filter basic test` → FAIL until the template is complete.
- [ ] **Step 3: Build the template** until `pnpm --filter basic build && pnpm --filter basic typecheck && pnpm --filter basic test && pnpm --filter basic lint` all pass, with `SKIP_ENV_VALIDATION=1` for the build.
- [ ] **Step 4: Run** `node scripts/check-example.mjs` → exit 0.
- [ ] **Step 5: Verify update safety:**
  1. Copy the example to a temp git repo.
  2. Edit `src/app/layout.tsx` and the text outside the markers in `AGENTS.md`, then commit.
  3. Change a stack-owned template file, and run `copier update --defaults`.
  4. Expect: the stack-owned file is updated; `layout.tsx` and the text outside the markers are unchanged; there are no `.rej` files.
- [ ] **Step 6: Commit** `feat(template): copier template and generated example app`.

---

### Task 14: CI, release and docs

**Files:**
- Create: `.github/workflows/ci.yml`, `.github/workflows/app-ci.yml`, `.github/workflows/release.yml`, `release-please-config.json`, `.release-please-manifest.json`, `README.md`, `packages/stack/README.md`, `docs/runbook.md`, `docs/upgrading.md`; Test: `packages/stack/test/pack.test.ts`, `packages/stack/test/workflows.test.ts`
- Source: cc `.github/workflows/ci.yml` (gate and integration-postgres jobs), cc `docs/deploy-runbook.md` (generic sections), roadtrip `ci.yml` (SHA-pinned actions, `ci-passed` aggregate), lew-ds `release.yml` (OIDC publish)

**Interfaces:**
- Produces:
  - **`app-ci.yml`** (`on: workflow_call`), with these jobs:
    - `gate`: checkout → setup-node from `.nvmrc` → `npm i -g pnpm@12.14.0` → `pnpm install --frozen-lockfile` → `pnpm lint` → `pnpm build` (`SKIP_ENV_VALIDATION=1`) → `pnpm typecheck` → `pnpm test` → `pnpm exec stack sync-blocks --check`;
    - `integration`: a `postgres:18` service plus `TEST_DATABASE_URL`, running `pnpm test`;
    - `ci-passed`: `if: always()`, needs both, fails on any failure or cancellation.

    Every `uses:` is pinned to a commit SHA, with the version in a comment.
  - **This repo's `ci.yml`:** package lint, build and test; the example build and test; `check-example.mjs` (installs `uv`); `actionlint`.
  - **`release.yml`:** release-please creates a single version and tag `vX.Y.Z` for the package, template and workflow together. Publishing runs `npm publish --provenance --access public` from `packages/stack` with `id-token: write` (trusted publishing).
    **Changed during build (ruling R26 and the Task 14 decisions):** tags are plain `vX.Y.Z` (`include-component-in-tag: false`), one `"."` release-please package of type `simple` whose `extra-files` bump `packages/stack/package.json` and `copier.yml`'s `stack_version` default (`x-release-please-version`); the first release is pinned with `release-as: 1.0.0` until it ships; the first publish is manual (`docs/runbook.md`).
  - **Template `renovate.json`:** groups `@wwchen/stack`, its peer dependencies, and `wwchen/bootstrap-stack` workflow refs into one PR. A custom regex manager handles `uses: wwchen/bootstrap-stack/.github/workflows/app-ci.yml@vX.Y.Z`.
  - **`docs/runbook.md`** covers:
    - creating the Neon project and running `stack neon seed`;
    - the shared `preview` branch and its Preview-scoped `DATABASE_URL`;
    - Preview-scoped secrets: its own `TOKEN_ENCRYPTION_KEY`, and no production third-party keys;
    - Deployment Protection;
    - the shared Resend domain and `EMAIL_FROM`;
    - UptimeRobot with `CRON_SECRET`;
    - shared free-plan budgets;
    - first publish: `npm login`, a manual `npm publish` of 1.0.0, then configuring the trusted publisher;
    - the GitHub App or token needed so bot PRs trigger CI.
  - **`docs/upgrading.md`:** how an app takes a release: merge the Renovate PR, then the copier-update PR, then run `sync-blocks`.

- [ ] **Step 1: Failing tests:**
  - **`pack.test.ts`:** runs `npm pack --dry-run --json`. Asserts the tarball contains `dist/`, `configs/`, `blocks/`, `README.md` and the `bin` entry, and contains no `test/`, `.env`, `src/`, or `*.log`.
  - **`workflows.test.ts`:** every `uses:` in the three workflows is `@<40-hex sha>`; `app-ci.yml` has a `ci-passed` job with `if: always()`; the template's `renovate.json` groups `@wwchen/stack` with the workflow ref.
- [ ] **Step 2–4:** FAIL → implement → PASS. Run `actionlint` → clean.
- [ ] **Step 5: Run the whole gate:** `pnpm lint && pnpm -r build && pnpm test && node scripts/check-example.mjs` → all pass.
- [ ] **Step 6: Commit** `ci: app CI workflow, release and docs`.
