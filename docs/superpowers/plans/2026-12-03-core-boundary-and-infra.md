# The core's boundary and the infra package: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Free `@wwchen/stack` of every other `@wwchen/stack-*` package by giving it contracts that packages fill, and have each app compose its packages in `stack.config.ts`. `vercel-build` and `doctor` move to a new `@wwchen/stack-infra`, the user commands to `@wwchen/stack-auth`, and the codemod to a new `@wwchen/stack-upgrade`.

**Architecture:** The core exports types (`StackPackage`, `CommandContext`, `BuildStep`, `DoctorCheck`, `Gate`, `HealthCheck`, `EnvFragment`) and `defineStack`. The `stack` CLI becomes a host. It loads the app's `stack.config.ts`, merges a built-in package (the core's own commands) with the composed ones, refuses clashes, and dispatches. Every package-specific piece reaches the core as a value the app passes in: an env fragment, a gate, a health check, a block, a build step or a doctor check.

**Tech Stack:** TypeScript 6 (Node 24 type stripping), pnpm 12 workspace, Vitest, zod 4, the TypeScript compiler API (codemod), Copier 9.19.1, GitHub Actions, release-please.

**Spec:** `docs/superpowers/specs/2026-12-03-core-boundary-and-infra-design.md`, which this plan argues from. Read it first.

## Global Constraints

- The core (`packages/stack`) ends with no `@wwchen/stack-*`, `better-auth` or `resend` in any dependency section or any `src/` import, and no `BETTER_AUTH_SECRET`, `GOOGLE_CLIENT_`, `RESEND_API_KEY`, `EMAIL_FROM` or `MAGIC_LINK_SINK_PATH` in `src/`, `blocks/` or `configs/`.
- No contract type in the core names a package or a domain concept: no user, role, session, database, migration or mail.
- A package reaches another only through its public `exports`, never `dist/` paths or internals. `@wwchen/stack-notify` imports no stack package, not even a type.
- Imports go one way only: auth and infra take the core as a **peer** (`"@wwchen/stack": "workspace:*"` in `peerDependencies`, plus `devDependencies` for tests). The core never imports them.
- Silent failure is forbidden. A command claimed by two packages refuses to run and names both. A `--check` against a stale or orphaned block fails. A codemod shape it cannot rewrite is printed as `<file>:<line>: <what to do>`.
- A package's `/stack` entry is light: every `stack` command imports it through `stack.config.ts`, so at module load it imports only its own small modules and `@wwchen/stack` types. A command's code (and `better-auth`, `typescript`, the Vercel CLI wrapper) loads only in that command's loader. Each package's boundary test checks this statically: no specifier in the files its `dist/stack.js` imports at load names `better-auth` or `next`.
- An app's `env.ts` loads light entries only: `@wwchen/stack/env`, `@wwchen/stack/db/env`, `@wwchen/stack/connections/env`, `@wwchen/stack-auth/env`, `@wwchen/stack-notify`. None of them imports `pg`, `@vercel/functions` or `better-auth`.
- Implementation starts on `claude/nifty-knuth-niz8xl` once the docs PR that carries this plan has merged (one branch per repo).
- Relative imports carry `.ts`. Every new package copies `packages/notify`'s layout: `tsconfig.json`, `tsconfig.build.json`, `vitest.config.ts`, `LICENSE`, `README.md`, `files: ["dist"]`, and `build` / `test` / `typecheck` scripts.
- The repo's rules: rule 9 (describe what is, never what was), no hard-wrapped prose, never name a downstream app. Commits use a conventional subject and at most a one-line body, ending with the session trailers.
- Gate per task: `pnpm example && pnpm lint && pnpm -r build && pnpm typecheck && pnpm test`, all green.
- One branch, `claude/nifty-knuth-niz8xl`, and one PR for the whole plan. Its title is `feat!: compose packages in stack.config.ts; add stack-infra and stack-upgrade`. It is a breaking release; apps move through the codemod.

## Review Focus

1. **An app with no `stack.config.ts`** (every app before the upgrade, and the codemod's input) runs `stack sync-blocks`, `stack db:upgrade` and `stack with-neon` exactly as today. Test: Task 1's "no config runs built-ins".
2. **`stack.config.ts` that throws on import, or has no default export**: the host reports one line naming the file and exits 1. It never falls back to built-ins silently. Test: Task 1.
3. **A build step that throws on Vercel**: the build fails, naming the step, and `next build` never runs. Test: Task 7.
4. **An env name defined by two fragments, or by a fragment and the app** (`APP_URL` re-declared in the app's schema): an error at startup that names both sources. Test: Task 2.
5. **`copier update` leaves a 3-way-merge conflict in a file the codemod edits** (`env.ts`, `vitest.config.ts`): the codemod leaves the file as it is and prints it as a to-do, never parses past `<<<<<<<` markers. Test: Task 8.

---

## File structure

| File | Responsibility |
|---|---|
| `packages/stack/src/stack/contracts.ts` (new) | The integration types and `defineStack`; exported from `@wwchen/stack` (`src/index.ts`) |
| `packages/stack/src/cli/host.ts` (new) | Loads `stack.config.ts`, merges packages, clash and usage, `CommandContext` from `Cli` |
| `packages/stack/src/cli/builtin.ts` (new) | The built-in `StackPackage` (name `stack`): the core's commands, the migrate build step, the db and connections doctor checks, the core's blocks |
| `packages/stack/src/http/{safe-next,client-ip,index}.ts` | `safeNext` and `clientIp`, moved from auth; the new `./http` export |
| `packages/stack/src/db/{env,health,branches}.ts` (new) | `dbEnv` (`@wwchen/stack/db/env`), `databaseCheck` (`@wwchen/stack/db`) and `databaseEnv` (`@wwchen/stack/db/branches`) |
| `packages/stack/src/db/doctor.ts` (new) | The db doctor checks and the migrate build step, taken out of `cli/doctor.ts` and `cli/vercel-build.ts` |
| `packages/infra/` (new) | `@wwchen/stack-infra`: `/stack` exports `infra()` with `vercel-build` and `doctor`; `src/vercel.ts` reads the hosting facts |
| `packages/auth/src/{stack,env,gate}.ts` (new) | `authCommands()`, `user:create` / `user:role`, `authEnv` / `authTestEnv`, the auth block, `auth.gate` |
| `packages/auth/blocks/`, `packages/notify/blocks/` (new) | Each package's agent-rules, `.env.example` and `.gitignore` blocks |
| `packages/notify/src/{stack,env}.ts` (new) | `notify()` (blocks, doctor check), `notifyEnv` |
| `packages/upgrade/` (new) | `@wwchen/stack-upgrade`: `migrate-suite.ts` moved here plus this release's edits; bin `stack-upgrade` |
| `template/stack.config.ts` (new) | The app's composition |

---

### Task 1: Contracts and the CLI host

**Files:**
- Create: `packages/stack/src/stack/contracts.ts`, `packages/stack/src/cli/host.ts`, `packages/stack/src/cli/builtin.ts`
- Modify: `packages/stack/src/index.ts` (export the contracts), `packages/stack/src/cli/index.ts` (`runCli` delegates to the host; `USAGE` goes)
- Test: `packages/stack/test/host.test.ts`; `test/cli-*.test.ts` keep passing unchanged

**Interfaces:**
- Produces, in `contracts.ts`, the spec's types exactly as written, with `CommandContext.packages: readonly StackPackage[]`; also `StackConfig = { packages: StackPackage[] }`; `DoctorFacts` (today's `Hosting`, renamed, with `EnvVarMeta`); `Finding` and `Severity` (moved from `cli/doctor.ts`, which re-imports them); `Env`, `ExecOptions` and `ExecResult` (moved from `cli/context.ts`, which re-exports them).
- Produces `defineStack(config: { packages: StackPackage[] }): StackConfig`. It throws `Error("stack.config.ts: two packages are named <name>")` on a duplicate package name and otherwise returns the config.
- Produces `builtinPackage(cli: Cli): StackPackage` with `name: "stack"`. Its commands are every command `runCli` dispatches today, each loader closing over `cli` (they keep using the full `Cli`: `sql`, `startLocalDatabase`, `username`).
- Produces `runCli(argv, deps)` with the same signature as today.

- [ ] **Step 1: Write the failing host tests** in `test/host.test.ts`. Each test makes a temp dir; "with a config" writes an empty `stack.config.ts` and fakes `deps.importModule` to return `{ default: defineStack({ packages: [...] }) }`.

```ts
it("runs a composed package's command with a context naming every package, built-in first", async () => {
  // a package "pkg" with command "hello" whose Command records (ctx, args) and returns 0
  expect(await runCli(["hello", "a"], deps)).toBe(0);
  expect(seen.args).toEqual(["a"]);
  expect(seen.ctx.packages.map((p) => p.name)).toEqual(["stack", "pkg"]);
  expect(Object.keys(seen.ctx).sort()).toEqual(["cwd", "env", "error", "exec", "log", "packages"]);
});
it("refuses a command two packages name, naming both, and runs nothing", ...);   // exit 1; error includes "a" and "b"; neither command ran
it("refuses a composed package that claims a built-in command", ...);            // "sync-blocks" from "pkg": exit 1, error names "stack" and "pkg"
it("prints every command with its package for an unknown command", ...);         // exit 2; error contains "hello  (pkg)" and "sync-blocks  (stack)"
it("runs only built-ins without stack.config.ts, and says so once", ...);        // sync-blocks exits 0; exactly one log/error line contains "composes no packages"
it("reports a stack.config.ts that throws or has no default export", ...);       // exit 1; error starts "stack.config.ts:"
it("loads a command's module only when that command runs", ...);                 // loader of an unrun command never called
```

- [ ] **Step 2: Run them.** `pnpm --filter @wwchen/stack test host` should FAIL (no module `../src/cli/host.ts`).

- [ ] **Step 3: Implement.** `host.ts` exports `loadPackages(cli: Cli): Promise<StackPackage[]>` and `runCommand(cli: Cli, argv: string[]): Promise<number>`. It reads `stack.config.ts` with `importApp(cli, "stack.config.ts")`, only when `existsSync` finds it. The clash check runs over all packages before dispatch. `runCli` keeps its `CliError` handling and calls `runCommand`. The usage line format is `  <command>  (<package>)`, one per command, sorted.

- [ ] **Step 4: Run the whole core suite.** `pnpm --filter @wwchen/stack test` should PASS. The existing `cli-*.test.ts` run with no config, so they cover the built-ins.

- [ ] **Step 5: Commit.** `feat(cli): compose packages from stack.config.ts`

### Task 2: Env fragments

**Files:**
- Modify: `packages/stack/src/env/define-env.ts`, `src/env/stack-env.ts` (becomes `coreEnv`), `src/env/index.ts`, `src/configs/vitest.ts` (drop `BETTER_AUTH_SECRET`), `src/env/testing.ts` (unchanged API)
- Create: `packages/stack/src/db/env.ts` (`dbEnv`, its own export `@wwchen/stack/db/env`), `packages/stack/src/connections/env.ts` (`connectionsEnv`, its own export `@wwchen/stack/connections/env`); both import only `zod`, `packages/auth/src/env.ts` (new export `@wwchen/stack-auth/env`), `packages/notify/src/env.ts` (re-exported from notify's `.`)
- Modify: `packages/notify/package.json` (add `"zod": "4.6.7"` to `dependencies`; the commit body gives the reason: notify's env fragment is a zod shape), `packages/auth/package.json` (`"@wwchen/stack": "workspace:*"` in `peerDependencies` and `devDependencies`: `authEnv` `satisfies EnvFragment`), `packages/auth/test/boundary.test.ts` (`@wwchen/stack` is allowed only in those two sections), `template/src/lib/env.ts`, `template/vitest.config.ts`
- Test: `packages/stack/test/env.test.ts`, `packages/auth/test/env.test.ts`, `packages/notify/test/env.test.ts`

**Interfaces:**
- Produces `EnvFragment<S extends z.ZodRawShape = z.ZodRawShape> = { schema: S; productionRequired?: readonly (keyof S & string)[]; groups?: Readonly<Record<string, readonly (keyof S & string)[]>>; buildPlaceholders?: Partial<Record<keyof S & string, string>> }` in `contracts.ts`.
- Produces `defineEnv<const F extends readonly EnvFragment[], S extends z.ZodRawShape = {}>(spec: { fragments?: F; schema?: S; productionRequired?: readonly string[]; groups?: Readonly<Record<string, readonly string[]>> }, source?: EnvSource): z.infer<z.ZodObject<MergedShape<F> & S>>`. `MergedShape<F>` is the intersection of `F[number]["schema"]`. `buildPlaceholders` replaces the `DATABASE_URL` special case: in the build or skip phase, an unset variable with a placeholder takes it.
- Produces `coreEnv` (`@wwchen/stack/env`) with `NODE_ENV`, `APP_URL`, `CRON_SECRET`, `HEALTH_TOKEN`, `TRUSTED_PROXY_HOPS`, `LOG_LEVEL`, and `productionRequired: ["APP_URL"]`. `dbEnv` has `DATABASE_URL`, `DATABASE_URL_UNPOOLED`, `PRODUCTION_DATABASE_HOST`, with `productionRequired: ["DATABASE_URL"]` and `buildPlaceholders: { DATABASE_URL: "postgres://unused:unused@127.0.0.1:1/unused" }`. `connectionsEnv` has `TOKEN_ENCRYPTION_KEY`. `authEnv` has `BETTER_AUTH_SECRET`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, the `google` group and `productionRequired: ["BETTER_AUTH_SECRET"]`. `notifyEnv` has `RESEND_API_KEY`, `EMAIL_FROM`, `MAGIC_LINK_SINK_PATH` and `productionRequired: ["RESEND_API_KEY", "EMAIL_FROM"]`. Each field keeps today's zod definition and comment from `stack-env.ts`.
- Produces `authTestEnv = { BETTER_AUTH_SECRET: "test-only-better-auth-secret-not-a-real-secret" }` (`@wwchen/stack-auth/env`).
- Removes `stackEnvSchema`, `stackProductionRequired`, `stackGroups`, `stackEnv` and `StackEnv`. `isProductionEnv` stays.

- [ ] **Step 1: Write the failing tests.** Change auth's boundary test so `@wwchen/stack` may appear only in `peerDependencies` and `devDependencies`, and no other `@wwchen/stack-*` except `-notify` appears anywhere. Then move `env.test.ts`'s existing cases onto `defineEnv({ fragments: [coreEnv, dbEnv, …] })`, then add:

```ts
it("refuses a name two fragments define, naming both", () => {
  expect(() => defineEnv({ fragments: [coreEnv, { schema: { APP_URL: z.string() } }] }, {}))
    .toThrow(/APP_URL is defined twice: by fragment 1 and fragment 2/);
});
it("refuses a name a fragment and the app's schema both define", ...);   // /APP_URL is defined twice: by fragment 1 and the app's schema/
it("takes a fragment's build placeholder only in the build phase", ...); // NEXT_PHASE build: DATABASE_URL === the placeholder; without it: ConfigError on DATABASE_URL
it("merges productionRequired and groups from every fragment", ...);     // NODE_ENV=production, nothing set: problems name APP_URL, DATABASE_URL
```

- [ ] **Step 2: Add the fragment tests in auth and notify.** `notifyEnv`: `EMAIL_FROM` defaults to `"App <no-reply@example.invalid>"`. `authEnv`: one Google variable alone fails the `google` group. `authTestEnv.BETTER_AUTH_SECRET.length >= 32`.

- [ ] **Step 3: Run them.** `pnpm -r test env` should FAIL.

- [ ] **Step 4: Implement** the signature above and the five fragments. A fragment's position names it in errors (`fragment 1` is the first).

- [ ] **Step 5: Move the template onto fragments.** `env.ts` uses `fragments: [coreEnv, dbEnv, authEnv, notifyEnv]`, with its own schema keeping `ALLOW_REMOTE_DATABASE` and `ENV_FILE`. `vitest.config.ts` passes `test.env: authTestEnv`. Update `configs.test.ts`'s expectation that the preset sets `BETTER_AUTH_SECRET`: it now sets only `TZ`.

- [ ] **Step 6: Run the gate.** All PASS, including the example's own tests.

- [ ] **Step 7: Commit.** `feat(env)!: env fragments; each package owns its variables`

### Task 3: Gates and health checks

**Files:**
- Modify: `packages/stack/src/next/api.ts`, `src/next/health.ts`, `src/stack/contracts.ts`
- Create: `packages/stack/src/db/health.ts` (`databaseCheck`, exported from `@wwchen/stack/db`), `packages/auth/src/gate.ts`
- Modify: `packages/auth/src/index.ts` (`StackAuth.gate`), `template/src/app/api/health/route.ts`
- Delete: `packages/stack/test/helpers/auth.ts` once nothing imports it
- Test: `packages/stack/test/api.test.ts`, `test/health.test.ts`, `packages/auth/test/gate.test.ts`

**Interfaces:**
- Produces, in `contracts.ts`, `Gate<P>`, `GateResult<P>` and `HealthCheck` exactly as in the spec.
- Produces `apiHandler<P, C = unknown>(opts: { label: string; gate: Gate<P> }, fn: (req: Request, ctx: C, principal: P) => Promise<Response>)`. On 401 it answers `unauthenticated` / "Sign in to continue."; on 404, `not_found` / "Not found.". A gate that throws is answered as a 500, like any bug. `ApiHandlerOptions` is now `{ label; gate }`.
- Produces `healthRoute(opts: { token?: string; checks?: HealthCheck[] })`. With the token, it answers `{ ok: true, ...each check's fields in order }`. A check that throws contributes `{ [check.name]: "unknown" }`. Status 200 and `cache-control: no-store` as today.
- Produces `databaseCheck(db: NodePgDatabase<any>, opts?: { migrationsFolder?: string }): HealthCheck` with name `"database"`. Its fields: `{ db: "up", migrations }`, `{ db: "down", migrations: "unknown" }`, and `migrations: "unknown"` when the status read fails.
- Produces `StackAuth.gate(opts?: { admin?: boolean }): Gate<Session>`. No session gives 401; with `admin`, a non-admin gives 404; otherwise `{ ok: true, principal: session }`. It reads `getSession(headers)`.
- Consumes from Task 1: `contracts.ts` (auth imports `type Gate` from `@wwchen/stack`, its peer since Task 2).

- [ ] **Step 1: Rewrite `api.test.ts` onto a fake gate.** `const gate = (r: GateResult<{ id: string }>): Gate<{ id: string }> => async () => r;`. Keep every existing guard and envelope case. Add:

```ts
it("hands the gate's principal to the handler", ...);              // fn receives { id: "u1" }
it("answers the gate's 404 as not_found, never 403", ...);         // status 404, body.error.code "not_found"
it("answers a gate that throws as a 500 and logs the label", ...);
```

- [ ] **Step 2: Rewrite `health.test.ts` onto checks.** Without the token, the answer is `{ ok: true }` and no check runs. With the token, two checks' fields are merged in order, and a throwing check gives `"unknown"`. `databaseCheck` keeps today's `up` / `down` / `unknown` cases.

- [ ] **Step 3: Write `auth/test/gate.test.ts`.** No session gives 401. A user with `admin` gives 404. An admin gives `ok` with the session. Without `admin`, a user is `ok`.

- [ ] **Step 4: Run them.** They should FAIL. Implement, then run them again: PASS.

- [ ] **Step 5: Update the template's health route** to `healthRoute({ token: env.HEALTH_TOKEN, checks: [databaseCheck(db)] })`. The gate is green, the example included.

- [ ] **Step 6: Commit.** `feat(next)!: apiHandler takes a gate, healthRoute takes checks`

### Task 4: `safeNext`, `clientIp` and the connections table move into the core

**Files:**
- Move: `packages/auth/src/safe-next.ts` → `packages/stack/src/http/safe-next.ts`, `packages/auth/src/http/client-ip.ts` → `packages/stack/src/http/client-ip.ts`, and their tests from `packages/auth/test/` to `packages/stack/test/`
- Create: `packages/stack/src/http/index.ts`, plus the `"./http"` export in `packages/stack/package.json`
- Modify: `packages/auth/src/index.ts` (imports `safeNext` from `@wwchen/stack/http` and no longer re-exports `safeNext` or `clientIp`), `packages/stack/src/connections/index.ts`, `packages/stack/src/connections/table.ts`
- Test: `packages/stack/test/connections.test.ts`, the moved `safe-next` and `client-ip` tests

**Interfaces:**
- Produces `@wwchen/stack/http`: `safeNext(raw: unknown, fallback?: string): string` and `clientIp(headers: Headers, hops: number): string | null`, unchanged.
- Produces `connectionTable(users: { id: AnyPgColumn }): ConnectionTable`, a structural user table. `drizzle-kit` output for the template's schema is unchanged: `pnpm --dir examples/basic exec stack db:check` passes.

- [ ] **Step 1: Move the tests first.** Run them from the core: FAIL (no `src/http/safe-next.ts`).
- [ ] **Step 2: Move the files and change the imports.** `pnpm -r typecheck` should PASS. Then run the gate: all PASS.
- [ ] **Step 3: Commit.** `refactor!: safeNext and clientIp live in @wwchen/stack/http`

### Task 5: Per-package blocks, and the template's `stack.config.ts`

**Files:**
- Modify: `packages/stack/src/cli/sync-blocks.ts`, `src/cli/builtin.ts` (the core's `blocks`), `packages/stack/blocks/*` (auth and mail lines out)
- Create: `packages/auth/blocks/{CLAUDE.md,AGENTS.md,env.example,gitignore}`, `packages/notify/blocks/{CLAUDE.md,AGENTS.md,env.example,gitignore}`, `packages/auth/src/stack.ts` (export `./stack`), `packages/notify/src/stack.ts` (export `./stack`); add `"blocks"` to both packages' `files`
- Create: `template/stack.config.ts`
- Modify: `copier.yml` (on update, `_exclude` gets `stack.config.ts`, beside the example component's entry), `scripts/render-example.mjs` (renders only: drop `--no-blocks` and the `sync-blocks` call), root `package.json` `example` script, `.github/workflows/ci.yml`
- Test: `packages/stack/test/sync-blocks.test.ts`, `test/copier-tasks.test.ts`

**Interfaces:**
- Consumes from Task 1: `StackPackage.blocks`, `loadPackages`.
- Produces `syncBlocks(cwd: string, packages: readonly StackPackage[], opts?: { check?: boolean }): Promise<{ changed: string[] }>`. Each package's block is marked with its own name: `<!-- BEGIN:<name> -->` / `<!-- END:<name> -->` and `# BEGIN:<name>` / `# END:<name>`. The built-in package is named `stack`, so the core's markers stay as they are. A new block is appended after the last block in the file. A marked block whose name is not a composed package is removed; with `check`, it counts as stale.
- Produces `notify(): StackPackage` (name `@wwchen/stack-notify`, blocks only). It is typed structurally, with no import of the core.
- Produces `authCommands(opts: { auth: () => Promise<unknown> }): StackPackage` (name `@wwchen/stack-auth`, blocks only in this task; commands come in Task 6). It is declared with `satisfies StackPackage`.
- The template's `stack.config.ts` composes `notify()` and `authCommands({ auth: () => import("./src/lib/auth.ts").then((m) => m.auth) })`.

- [ ] **Step 1: Split the core's blocks.** Move each item the spec's Agent rules list names (the Better Auth and Resend parts of the Stack line, the sign-in, session and magic-link security rules, "every user has an email", "everyone signs in by email…", the user-command rows, the auth and mail `.env.example` lines, `.magic-links.log`) into the auth or notify block. "Better Auth never stores third-party API tokens" goes to auth. The core keeps "Connected-account tokens are encrypted at rest (AES-256-GCM)". The variable examples drop `EMAIL_FROM` (`APP_URL`, `NEON_PROJECT_ID`).
- [ ] **Step 2: Write the failing sync-blocks tests.**

```ts
it("writes each package's block under its own markers, in config order", ...);            // CLAUDE.md: BEGIN:stack … END:stack, then BEGIN:@wwchen/stack-auth …
it("removes a block for a package the app no longer composes", ...);                       // after dropping auth: no BEGIN:@wwchen/stack-auth
it("--check fails on a missing, stale or orphaned package block", ...);                    // three cases, each changed.length > 0
it("leaves an app's own text between blocks untouched", ...);
```

- [ ] **Step 3: Run them.** They should FAIL. Implement, then PASS. `syncBlocksCommand` passes `ctx.packages`.
- [ ] **Step 4: Change the example render order.** Rendering writes `stack.config.ts`, which imports the workspace packages, so sync-blocks has to run after install. Set the `example` script to `pnpm --filter "./packages/**" build && node scripts/render-example.mjs && pnpm install && pnpm --dir examples/basic exec stack sync-blocks`. In `ci.yml`, the `check` and `postgres` jobs build every package, render, install frozen, then run `pnpm --dir examples/basic exec stack sync-blocks` before lint. The `actionlint` job renders with no flag. `copier-tasks.test.ts`'s task list is unchanged here.
- [ ] **Step 5: Run the gate.** All PASS. The example's `CLAUDE.md` holds three blocks.
- [ ] **Step 6: Commit.** `feat(sync-blocks)!: each composed package writes its own block`

### Task 6: The user commands move to auth, and the core drops auth and notify

**Files:**
- Move: `packages/stack/src/cli/user-create.ts` → `packages/auth/src/commands/users.ts`; `packages/stack/test/user-create.test.ts` → `packages/auth/test/user-commands.test.ts`
- Create: `packages/stack/src/db/branches.ts`, its own export `@wwchen/stack/db/branches`. It is never re-exported from `@wwchen/stack/db`, which the app's runtime bundles: `cli/context.ts` reads the package's `package.json` at load and reaches the PGlite helpers.
- Modify: `packages/auth/src/stack.ts` (adds the commands), `packages/stack/src/cli/builtin.ts` (drops them), `packages/stack/package.json` (removes `@wwchen/stack-auth` and `@wwchen/stack-notify`)
- Create: `packages/stack/test/boundary.test.ts`
- Test: the files above

**Interfaces:**
- Produces `databaseEnv(ctx: Pick<CommandContext, "cwd" | "env" | "exec" | "log" | "error">, opts: { preview: boolean; username?: string }): Promise<Record<string, string>>`. It returns today's `previewBranchEnv` or `devBranchEnv` result. `username` defaults to `os.userInfo().username`. It wraps `cli/neon.ts` through `resolveDeps`.
- Produces `authCommands({ auth })` with commands `user:create` and `user:role`. Each assigns `databaseEnv(...)` onto `ctx.env`, loads `.env` with `loadEnvFile` from `@wwchen/stack/env` (real variables win), then awaits `opts.auth()`. Messages and exit codes are today's. "src/lib/auth.ts must export `auth`" becomes "stack.config.ts: authCommands' `auth` loader must return a StackAuth."
- The core's `src/` no longer imports `@wwchen/stack-auth` anywhere. `migrate-suite.ts` names the packages as strings and imports none, so it may stay until Task 8.

- [ ] **Step 1: Write the core's boundary test.**

```ts
it("declares no @wwchen/stack-* package in any dependency section", ...);
it("imports no @wwchen/stack-*, better-auth or resend in src/", ...);   // regex over import/export-from/dynamic import specifiers in every src file
it("keeps src/cli/ out of @wwchen/stack/db's import graph", ...);    // walk relative imports from src/db/index.ts: none resolves under src/cli/
```

- [ ] **Step 2: Run it.** It should FAIL (`dependencies` holds both packages).
- [ ] **Step 3: Move the commands.** Port `user-create.test.ts` onto `runCli` with a config composing `authCommands` around a fake `StackAuth`'s `users`. Every existing case stays: duplicate, last admin, `--preview`, usage.
- [ ] **Step 4: Remove the dependencies, then `pnpm install`.** The gate is green; the boundary test passes.
- [ ] **Step 5: Commit.** `feat!: user:create and user:role are @wwchen/stack-auth's; the core imports no package`

### Task 7: `@wwchen/stack-infra`: the build and the audit

**Files:**
- Create: `packages/infra/` (the layout from Global Constraints; `peerDependencies` and `devDependencies` hold `"@wwchen/stack": "workspace:*"`; exports `./stack`), `packages/infra/src/{stack,vercel-build,doctor,hosting}.ts`
- Move: `packages/stack/src/cli/doctor.ts` → `packages/infra/src/hosting.ts` (`readHosting`, `envVarMeta`, framework checks) and `packages/stack/src/db/doctor.ts` (the database, Neon-integration, `CRON_SECRET` and `TOKEN_ENCRYPTION_KEY` checks); `packages/stack/src/cli/vercel-build.ts` → `packages/stack/src/db/doctor.ts`'s `migrateStep` (the checks and `migrate`), with `next build` going to infra. Tests move to match: `doctor.test.ts` and `vercel-build.test.ts` split between `packages/stack/test` and `packages/infra/test`.
- Create: auth's doctor check (`BETTER_AUTH_SECRET`, `GOOGLE_CLIENT_SECRET`) in `packages/auth/src/stack.ts`; notify's (`RESEND_API_KEY`) in `packages/notify/src/stack.ts`
- Modify: `template/stack.config.ts` (adds `infra()` first), `template/package.json.jinja` (`"@wwchen/stack-infra": "{{ stack_version }}"`), the template's `pnpm-workspace.yaml` (`minimumReleaseAgeExclude` gets `@wwchen/stack-infra`) and `renovate.json` (its `@wwchen/stack` group gets `@wwchen/stack-infra`), `packages/stack/src/cli/neon.ts:190` (its comment names `BETTER_AUTH_SECRET`; say "sign-in needs nothing on the branch" without naming auth's variable), the core's boundary test (adds the variable-name scan), `packages/stack/README.md`
- Test: `packages/infra/test/{vercel-build,doctor,boundary}.test.ts`

**Interfaces:**
- Produces `infra(): StackPackage` (name `@wwchen/stack-infra`, `satisfies StackPackage`) with commands `vercel-build` and `doctor`, plus a block holding the two rows from the core's Commands table (`Build … stack vercel-build`, `Check the Vercel project's setup`), which leave the core's block.
- `vercel-build`: for each package in `ctx.packages`, for each `buildSteps` entry, in order, `await step.run(ctx)`. A throw ends the command with exit 1 and `[build] <step name>: <message>`. Then `pnpm exec next build` with `inherit: true`, returning its code.
- `doctor`: reads `DoctorFacts` (`readHosting`), runs infra's framework checks and then every package's `doctorChecks`, and sorts and prints as today, exiting 1 on an error.
- The built-in package's `buildSteps: [migrateStep]`, `name: "migrate"`. It is a no-op unless `VERCEL_ENV` is `preview` or `production`, and it throws `CliError` with today's messages.
- Each package's preview-own-secret warning has today's wording, written in its own package. Notify inlines its few lines rather than import a helper.

- [ ] **Step 1: Write the failing infra tests.**

```ts
it("runs every package's build steps in config order, then next build", ...);          // calls: ["stack:migrate", "pkg:step", "pnpm exec next build"]
it("fails the build naming the step that threw, and never runs next build", ...);     // exit 1; error "[build] pkg-step: boom"; no next build call
it("prints infra's and every package's findings, errors first", ...);
it("exits 1 when any finding is an error", ...);
it("declares only @wwchen/stack, as a peer", ...);                                    // boundary
```

- [ ] **Step 2: Port the moved tests.** Every existing `vercel-build` and `doctor` case keeps its assertion, now against the package that owns the check.
- [ ] **Step 3: Add the variable-name scan to the core's boundary test.** It covers `src/`, `blocks/` and `configs/`, looking for `BETTER_AUTH_SECRET`, `GOOGLE_CLIENT_`, `RESEND_API_KEY`, `EMAIL_FROM` and `MAGIC_LINK_SINK_PATH`.
- [ ] **Step 4: Run them.** They should FAIL. Implement and `pnpm install`, then the gate is green. In the rendered example, `pnpm --dir examples/basic exec stack vercel-build` with no `VERCEL_ENV` builds.
- [ ] **Step 5: Commit.** `feat(infra): @wwchen/stack-infra holds vercel-build and doctor`

### Task 8: `@wwchen/stack-upgrade`: the codemod

**Files:**
- Create: `packages/upgrade/` (the layout from Global Constraints; `"bin": { "stack-upgrade": "dist/index.js" }`; `"typescript"` in `dependencies` at the root's pinned version; no stack package in any section)
- Move: `packages/stack/src/cli/migrate-suite.ts` → `packages/upgrade/src/suite.ts`; `packages/stack/test/migrate-suite.test.ts` and `test/fixtures/migrate-suite/` → `packages/upgrade/test/`
- Create: `packages/upgrade/src/{index,context,release-0-10}.ts`
- Modify: `packages/stack/src/cli/builtin.ts` (drops `migrate-suite`), `copier.yml` (the task becomes `pnpm dlx @wwchen/stack-upgrade@{{ stack_version }}`), the template's `pnpm-workspace.yaml` (`minimumReleaseAgeExclude` gets `@wwchen/stack-upgrade`: `copier update` writes it before the task runs, so a release minutes old is not held back by the app's release-age gate), `packages/stack/test/copier-tasks.test.ts`, `template/.github/workflows/copier-update.yml` (comments)
- Test: `packages/upgrade/test/{suite,release,boundary}.test.ts`

**Interfaces:**
- Produces `runUpgrade(argv: string[], deps: { cwd: string; exec; log; error; env }): Promise<number>`. It refuses with exit 1 unless the app's installed `node_modules/@wwchen/stack/package.json` version equals the upgrade package's own version, with today's message. `--expect` goes. It runs today's suite move, then this release's edits.
- This release's edits, each on the TypeScript syntax tree, each a no-op when already done, every edit worked out before any write:
  1. **Write `stack.config.ts` when absent.** It composes `infra()` always, `notify()` if `package.json` depends on `@wwchen/stack-notify`, and `authCommands(...)` with the `src/lib/auth.ts` loader if it depends on `@wwchen/stack-auth` and that file exists. If it depends on auth but the file is absent, print a to-do.
  2. **Add `@wwchen/stack-infra`** at the stack's spec to `dependencies` and to `pnpm-workspace.yaml`'s release-age exemptions (the suite move's existing mechanism).
  3. **Move `env.ts` onto fragments.** `defineEnv({ schema: { ...stackEnvSchema, …own }, productionRequired: [...stackProductionRequired, …], groups: { ...stackGroups, … } })` becomes `fragments: [coreEnv, dbEnv, <connectionsEnv if any source imports @wwchen/stack/connections>, <authEnv if auth>, <notifyEnv if notify>]`. The app's own fields, required names and groups stay; the imports are rewritten. Every name is defined once: an app field whose name a fragment also defines (an app's own `EMAIL_FROM` with another default) is kept, and printed as `<file>:<line>: <NAME> is also defined by <fragment>; keep one`. The app then fails at startup until someone resolves it, so the upgrade PR's CI shows it. A bare `stackEnv()` call becomes the same `defineEnv` with no own fields.
  4. **Rewrite `apiHandler({ auth: X, admin: Y, …rest }, fn)` object-literal calls, in any file**, to `apiHandler({ gate: X.gate({ admin: Y }), …rest }, fn)`. Without `admin`, the result is `X.gate()`.
  5. **Rewrite `healthRoute({ db: D, migrationsFolder: M?, token })`** to `healthRoute({ token, checks: [databaseCheck(D, { migrationsFolder: M })] })`, adding `databaseCheck`'s import from `@wwchen/stack/db`.
  6. **Pass `authTestEnv` in `vitest.config.ts`:** in `stackVitestConfig({ test: { env: { ...authTestEnv, …existing } } })`, when the app depends on auth.
  7. **Move imports of `safeNext` and `clientIp`** from `@wwchen/stack-auth` to `@wwchen/stack/http`, splitting a mixed import the way the suite move splits `waitForMagicLink`.
  A file holding `<<<<<<<` conflict markers is not parsed: it is listed as `<file>: resolve the merge conflict, then run the upgrade again`.
  Any call or file in another shape is left unchanged and printed as `<file>:<line>: <what to change by hand>`. The exit code stays 0, and the copier-update workflow's PR body lists the lines.

- [ ] **Step 1: Write the failing release tests,** with fixtures under `packages/upgrade/test/fixtures/release-0-10/`: `template-shaped` (the 0.9 template rendered), `custom-shaped`, and `already-upgraded`.

```ts
it("brings a 0.9-shaped app to this release's shape", ...);                  // each edited file equals its expected/ twin
it("changes nothing on an app already upgraded, and installs nothing", ...);
it("changes nothing in the example the template renders", ...);             // the example rendered by `pnpm example`, as the old migrate-suite test did
it("prints an apiHandler call built from a variable, with file and line, and leaves it", ...);
it("prints env.ts in another shape and leaves it", ...);
it("lists a file with conflict markers and edits nothing in it", ...);
it("prints an app field that a fragment also defines, with its file and line", ...);   // EMAIL_FROM in the app schema: to-do names notifyEnv
it("refuses when the installed @wwchen/stack is another version", ...);
it("declares no @wwchen/stack-* package", ...);                              // boundary
```

- [ ] **Step 2: Move the suite code and its tests.** Swap `Cli` for the package's own `context.ts` and drop `--expect`. The old tests pass unchanged except the `--expect` cases, which become the version-equality case.
- [ ] **Step 3: Run the release tests.** They should FAIL. Implement `release-0-10.ts`, then PASS.
- [ ] **Step 4: Update the copier task.** Set it and `copier-tasks.test.ts`'s expected list to `pnpm dlx @wwchen/stack-upgrade@{{ stack_version }}`. The example render skips tasks, so CI is unaffected.
- [ ] **Step 5: Run the gate.** All PASS.
- [ ] **Step 6: Commit.** `feat(upgrade): @wwchen/stack-upgrade moves an app onto this release`

### Task 9: Release and docs

**Files:**
- Modify: `release-please-config.json` (`extra-files` gets `packages/infra/package.json` and `packages/upgrade/package.json`), `.github/workflows/release.yml` (the version check and publish loop run `notify stack auth infra upgrade`, with the comment's dependency order), `docs/runbook.md` (the release paragraph, plus the placeholder publish for `@wwchen/stack-infra` and `@wwchen/stack-upgrade`), `docs/upgrading.md` (this release's section), `README.md` (the package table and principles), the READMEs of `packages/stack`, `packages/auth` and `packages/notify`, and a new `packages/infra/README.md` and `packages/upgrade/README.md`
- Test: `packages/stack/test/workflows.test.ts`, `test/toolchain.test.ts`

- [ ] **Step 1: Extend the workflow test.** The publish loop names `notify stack auth infra upgrade` in that order, and each package's `package.json` is in release-please's `extra-files`. Run it: FAIL.
- [ ] **Step 2: Edit the config and workflow.** The test PASSes.
- [ ] **Step 3: Write the docs.** `upgrading.md`'s section covers what the codemod rewrites, the to-do lines it may print, and `stack.config.ts`. The runbook's step says the two new names need hand-published placeholders before this release's tag. The release notes, written by release-please from the PR title, say the codemod runs in each app's upgrade PR. `upgrading.md` says it too.
- [ ] **Step 4: Run the gate.** All PASS. `node scripts/check-wraps.mjs` is clean.
- [ ] **Step 5: Commit.** `docs: compose packages in stack.config.ts; release infra and upgrade`

---

**Before the owner merges:** the placeholders for `@wwchen/stack-infra` and `@wwchen/stack-upgrade` must exist on npm with trusted publishing set (`docs/runbook.md`). Otherwise the release's publish stops at `infra`.
