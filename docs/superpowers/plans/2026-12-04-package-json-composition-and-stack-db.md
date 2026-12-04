# The app's packages from package.json, and `@wwchen/stack-db`: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An app's packages are the stack packages its `package.json` lists; everything that depends on that list is derived when a command runs or written by `stack sync` and checked in CI; the database moves into `@wwchen/stack-db`; and an app with only the core and infra, rendered from the template as `examples/minimal`, builds, deploys, passes `stack doctor` and `stack check`, and gets nothing of a database, sign-in or mail.

**Architecture:** The CLI host discovers stack packages (an installed dependency whose `exports` has `./stack`), checks the stack packages each needs (non-optional peers), orders them by those needs, and calls each entry's default-export factory with its settings from an optional `stack.config.ts`. `stack sync` writes each package's marked blocks, whole owned files and three generated modules (`src/stack/{env,health,next}.ts`), recording what it owns in `stack.files.json`; `stack check` runs `sync --check` and each package's CI checks. The database's code, commands, build step, doctor checks, CI check, blocks and rules file move out of the core's built-in package into `@wwchen/stack-db`.

**Tech Stack:** TypeScript 6 (Node 24 type stripping), pnpm 12 workspace, Vitest, zod 4, Biome 2.5, the TypeScript compiler API (codemod), Copier 9.19.1, GitHub Actions, release-please.

**Spec:** `docs/superpowers/specs/2026-12-04-package-json-composition-and-stack-db-design.md`. Read it first; this plan argues from it.

## Global Constraints

- No hand-written list of packages anywhere but an app's `package.json`. The template's `renovate.json` and `pnpm-workspace.yaml` name the suite by pattern (`/^@wwchen\/stack/`, `@wwchen/*`).
- The core finds packages only by `exports["./stack"]`, and reads only npm's fields: `exports`, `peerDependencies`, `peerDependenciesMeta`, `version`, `dependencies`, `devDependencies`.
- Silent failure is forbidden. Every refusal is one line per problem, names the fix, ends the command with exit 1, and changes no file: an unlisted stack peer, a listed package not installed, two versions of the suite, a dependency cycle, settings for a package the app does not list, a factory that throws or returns a non-package, two packages owning one path, an unrecorded file at an owned path.
- The core (`packages/stack`) ends with no import of `pg`, `drizzle-kit` or `@electric-sql/*` anywhere in `src/`, `drizzle-orm` only under `src/connections/`, and no `DATABASE_URL` in `src/`, `blocks/`, `configs/` or `files/`.
- A package's `./stack` entry is light: at load it imports only its own small modules and `@wwchen/stack` types. Each package's boundary test checks this (as 0.10's do).
- Stack packages refer to each other only as peers (`"@wwchen/stack-db": "workspace:*"` in `peerDependencies`, plus `devDependencies` for tests). `@wwchen/stack-notify` imports no stack package, not even a type.
- Generated modules are exactly what Biome formats them to with the stack's config (2 spaces, line width 100); imports sorted segment by segment on `/`, which is Biome's order for these specifiers.
- Owned-file and generated-module paths are relative to the app's root, with `/` separators. `stack.files.json` is `{ "files": { "<path>": "<npm name>" } }`, keys sorted, 2-space JSON and a final newline. The core's owner name in it and in headers is `@wwchen/stack`; its blocks keep the marker name `stack`.
- Relative imports carry `.ts`. A new package copies `packages/infra`'s layout: `tsconfig.json`, `tsconfig.build.json`, `vitest.config.ts`, `LICENSE`, `README.md`, `build` / `test` / `typecheck` scripts, and `files` listing `dist` plus any of `blocks` and `files` it ships.
- The repo's rules: rule 9 (describe what is, never what was), no hard-wrapped prose, never name a downstream app. Commits: a conventional subject, at most a one-line body, ending with the session's trailers.
- Gate per task: `pnpm example && pnpm lint && pnpm -r build && pnpm typecheck && pnpm test`, all green, with Copier 9.19.1 on `PATH` (the worktree's `.venv/bin`).
- Branch `claude/inspiring-northcutt-1a8725`, rebased on `main` once the docs PR carrying this plan merges. One PR for the whole plan, titled `feat!: take an app's packages from package.json and move the database into stack-db`. It is a breaking release (0.11.0); apps move through the codemod.

## Review Focus

1. **A dependency listed in `package.json` but not installed** (the owner edited `package.json` and has not run `pnpm install`): the host says "`<name>` is in package.json but not installed: run `pnpm install`" and runs nothing, never a stack trace from `readFileSync`. Test: Task 2.
2. **pnpm's automatic peer install**: `@wwchen/stack-auth` installed without `@wwchen/stack-db` in the app's `package.json` resolves db from auth's own directory; the host must still refuse, naming `pnpm add @wwchen/stack-db@<version>`. Test: Task 2, with the peer present only in auth's `.pnpm` sibling folder.
3. **An app's own file at an owned path** (an adopted app with its own `src/app/api/health/route.ts` or `next.config.ts`): `stack sync` refuses, names the file, and writes nothing at all, not even the files before it. Test: Task 4.
4. **Removing a package**: after `pnpm remove`, `stack sync` deletes that package's recorded files, block and generated entries, says what it deleted, and leaves the app's scaffold-once files (its `src/lib/auth.ts`) alone. Test: Task 4.
5. **Generated modules under the app's lint**: an app's `pnpm lint` (`biome ci --error-on-warnings`) passes them unchanged for every package set, including none (`healthChecks` with no check, `tracing` empty). Test: Task 6, formatting each with the repo's Biome.

---

## File structure

| File | Responsibility |
|---|---|
| `packages/stack/src/stack/contracts.ts` | `StackFactory`, `PackageSettings`, `StackConfig { settings }`, `defineStack`, `Check`, `OwnedFile`, `Export`, `StackPackage`'s `checks` / `files` / `runtime`, `EnvFragment.testValues`, `CommandContext.importApp`, `CORE_PACKAGE`, `FILES_RECORD`, `GENERATED` |
| `packages/stack/src/cli/discover.ts` (new) | The app's stack packages from `package.json`: installed check, version check, needs, order, entry paths |
| `packages/stack/src/cli/host.ts` | Discovery, settings, factories, clashes, usage, `CommandContext` |
| `packages/stack/src/cli/sync.ts` (from `sync-blocks.ts`) | `stack sync [--check]`: blocks, owned files, generated modules, `stack.files.json` |
| `packages/stack/src/cli/generate.ts` (new) | The three generated modules' text from the packages' `runtime` |
| `packages/stack/src/cli/check.ts` (new) | `stack check` |
| `packages/stack/files/` (new) | The core's owned files: `src/app/api/health/route.ts`, `next.config.ts`, `.claude/rules/stack-ui.md` |
| `packages/db/` (new) | `@wwchen/stack-db`: everything in the core's `src/db/**`, the database commands and their CLI helpers, its blocks, `files/.claude/rules/stack-database.md`, its `./stack` factory |
| `packages/auth/files/` (new) | Auth's owned files: `src/proxy.ts`, `src/app/api/auth/[...all]/route.ts`, `src/app/(auth)/actions.ts` |
| `packages/{infra,notify,auth}/src/stack.ts` | Default-export factories; `authSettings` |
| `packages/upgrade/src/release-0-11/` (new) | The codemod's 0.11 step |
| `template/`, `copier.yml` | Create-time questions, settings-only `stack.config.ts`, generated-module imports, owned files removed, patterns |
| `scripts/render-example.mjs`, root `package.json` | Render, install and `stack sync` both examples |
| `.github/workflows/app-ci.yml` | `stack check` |
| `.github/workflows/release.yml`, `release-please-config.json`, `scripts/sync-pins.mjs` | `@wwchen/stack-db` in the release and the pins |

---

### Task 1: The contracts

**Files:**
- Modify: `packages/stack/src/stack/contracts.ts`, `packages/stack/src/index.ts`
- Test: `packages/stack/test/contracts.test.ts` (new)

**Interfaces:**
- Produces, exported from `@wwchen/stack`: `StackFactory`, `PackageSettings`, `Check`, `OwnedFile`, `Export`, and `StackPackage`'s `checks`, `files` and `runtime`, verbatim from the spec's "The contracts"; `EnvFragment.testValues`; `CommandContext.importApp(path)` (imports a file of the app by root-relative path); and the constants:
  - `CORE_PACKAGE = "@wwchen/stack"`
  - `FILES_RECORD = "stack.files.json"`
  - `GENERATED = { env: "src/stack/env.ts", health: "src/stack/health.ts", next: "src/stack/next.ts" } as const`
- `StackConfig` and `defineStack` keep `packages` here; Task 3 replaces them, so the template's `stack.config.ts` keeps working until then.

- [ ] **Step 1: Write the failing tests**: a `StackFactory<{ n: number }>` given `undefined` typechecks; a `StackPackage` with `checks`, `files` and `runtime` typechecks; `// @ts-expect-error` on a `runtime.env` that is a string.
- [ ] **Step 2: Run `pnpm --filter @wwchen/stack typecheck && pnpm --filter @wwchen/stack test contracts`**: FAIL.
- [ ] **Step 3: Add the types and constants.**
- [ ] **Step 4: Run them**: PASS.
- [ ] **Step 5: Commit** `feat(stack): contract types for factories, settings, owned files and runtime pieces`.

### Task 2: Discovery from package.json

**Files:**
- Create: `packages/stack/src/cli/discover.ts`
- Test: `packages/stack/test/discover.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type Installed = { name: string; version: string; dir: string; entry: string; needs: string[] };
  export function discover(cwd: string, coreVersion: string): Installed[]; // ordered; throws CliError
  ```
  `dir` is the installed package's real path; `entry` is `createRequire(join(cwd, "package.json")).resolve(`${name}/stack`)`; `needs` are the stack packages among its non-optional peers, each resolved from `dir` by walking up `node_modules` folders (Node's lookup, reading `package.json` directly, not through `exports`).
- Order: Kahn's algorithm over `needs`, taking the ready package with the lowest name each time.

- [ ] **Step 1: Write the failing tests.** A helper lays out a pnpm-shaped tree in a temp dir: each package's real folder at `node_modules/.pnpm/<name>@<v>/node_modules/<name>`, its peers as symlinked siblings there, a symlink at `node_modules/<name>` for each one the app lists, and `dist/stack.js` in each.
  - `takes the stack packages in dependencies and devDependencies, and nothing else`: a dependency with no `./stack`, and the core, are not in the result.
  - `orders each package after the stack packages it needs, ties by name`: listed `auth, notify, db, infra`, auth needing db and notify → `db, infra, notify, auth` (scoped names in the test).
  - `refuses a stack peer the app does not list`: auth needs db, present only as auth's sibling → exactly ``@scope/auth needs @scope/db: `pnpm add @scope/db@1.0.0`. Nothing was run.``
  - `ignores optional peers and peers that are not stack packages`.
  - `refuses a listed dependency that is not installed`: ``@scope/db is in package.json but not installed: run `pnpm install`.``
  - `refuses a version other than the core's, naming each`: `@scope/db is 0.9.0 and @wwchen/stack is 1.0.0: the suite is one version. Install every @wwchen/stack package at 1.0.0.`
  - `refuses a cycle, naming it`: `@scope/a and @scope/b need each other: nothing was run.`
- [ ] **Step 2: Run `pnpm --filter @wwchen/stack test discover`**: FAIL.
- [ ] **Step 3: Implement `discover`.**
- [ ] **Step 4: Run it**: PASS.
- [ ] **Step 5: Commit** `feat(stack): find an app's stack packages from package.json`.

### Task 3: The host composes what package.json lists, from each package's factory

**Files:**
- Modify: `packages/stack/src/stack/contracts.ts` (`StackConfig`, `defineStack`), `packages/stack/src/cli/host.ts`, `packages/stack/test/helpers/fake-cli.ts` (drop `NO_CONFIG_NOTE`), `packages/infra/src/stack.ts`, `packages/notify/src/stack.ts`, `packages/auth/src/stack.ts`, `packages/auth/package.json` (`@wwchen/stack-notify` from `dependencies` to `peerDependencies` and `devDependencies`), `template/stack.config.ts`
- Test: `packages/stack/test/host.test.ts` (rewritten around `package.json` and settings), `packages/stack/test/contracts.test.ts`, each package's `test/stack.test.ts` (new or extended) and `test/boundary.test.ts`

**Interfaces:**
- Consumes: `discover` (Task 2).
- Produces:
  - `StackConfig = { settings: PackageSettings[] }`; `defineStack(config: { settings: PackageSettings[] }): StackConfig`, throwing `stack.config.ts: two settings for <package>` on a repeated `package`. `NotAFactory` goes.
  - `loadPackages(cli: Cli): Promise<StackPackage[]>`: the built-in package, then each discovered entry's default export called with its settings (or `undefined`), imported with `cli.importModule(pathToFileURL(entry).href)`. `runCommand` as today, with `importApp` in the context. `uncomposed` and `NO_CONFIG` go.
  - `export default infra` (`StackFactory`), `export default notify` (structural; no stack import), `export default auth` (`StackFactory<AuthSettings>`), and from `@wwchen/stack-auth/stack`:
    ```ts
    export type AuthSettings = { auth: AuthLoader };
    export function authSettings(settings: AuthSettings): PackageSettings<AuthSettings>; // { package: "@wwchen/stack-auth", settings }
    ```
    Auth's factory without settings throws ``needs its settings in stack.config.ts: `defineStack({ settings: [authSettings({ auth: () => import("./src/lib/auth.ts").then((m) => m.auth) })] })` ``. The named factories `infra`, `notify` and `authCommands` go.
  - `template/stack.config.ts`: `defineStack({ settings: [authSettings({ auth: () => import("./src/lib/auth.ts").then((m) => m.auth) })] })`.

- [ ] **Step 1: Write the failing tests** (the host's helper writes fake packages as Task 2's does, and `importModule` maps each entry's file URL to a factory):
  - `runs a listed package's command, with a context naming every package, built-in first, in discovery order`.
  - `runs with no stack.config.ts and says nothing on stderr`.
  - `passes a package its settings from stack.config.ts, and undefined without them`.
  - `refuses settings for a package the app does not list`: `stack.config.ts: settings for @scope/x, which package.json does not list. Nothing was run.`
  - `reports a factory that throws as "<package>: <message>"`, exit 1.
  - `refuses a default export that is not a function, a result that is not a package, and a result named other than its package`, one line each.
  - `reports a stack.config.ts whose default export lists packages`: ``stack.config.ts: its default export lists packages, which come from package.json: export `defineStack({ settings })`. `pnpm dlx @wwchen/stack-upgrade` rewrites it.``
  - `defineStack` refuses two settings for one package; `// @ts-expect-error` on `defineStack({ packages: [] })`.
  - Each package: its default export's result is named as its `package.json`; auth's throws the message above without settings and gives `user:create` and `user:role` with them; `authSettings` tags its package.
  - Kept from today: clashes, usage, a throwing `stack.config.ts`, no default export, lazy command loading, exit codes.
- [ ] **Step 2: Run `pnpm -r test`**: the new tests FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the gate**: green; `examples/basic` composes infra, notify and auth with no change to its blocks.
- [ ] **Step 5: Commit** `feat!: compose the stack packages package.json lists, from each one's factory`.

### Task 4: `stack sync` owns files

**Files:**
- Move: `packages/stack/src/cli/sync-blocks.ts` → `packages/stack/src/cli/sync.ts`; `packages/stack/test/sync-blocks.test.ts` → `packages/stack/test/sync.test.ts`
- Modify: `packages/stack/src/cli/builtin.ts` (the command `sync` replaces `sync-blocks`), root `package.json` (`example` runs `stack sync`), `scripts/render-example.mjs` (its comment), `copier.yml` (the task is `pnpm exec stack sync`), `.github/workflows/app-ci.yml` (`stack sync --check`, until Task 7), and each block file's own comment naming the command

**Interfaces:**
- Produces:
  ```ts
  export type Output = { path: string; owner: string; text: string }; // owner: an npm name
  export const ownerOf: (pkg: StackPackage) => string;                 // the built-in `stack` → CORE_PACKAGE
  export function ownedOutputs(packages: readonly StackPackage[]): Output[]; // each package's `files`, read from `source`
  export const syncCommand: Command;                                    // `stack sync [--check]`
  ```
  `syncCommand` writes the blocks as today and `[...ownedOutputs(ctx.packages), ...generatedModules(ctx.packages)]`; `generatedModules` is a stub returning `[]` until Task 6. It plans every write and deletion first, refuses before touching anything, then applies, and records the outputs in `stack.files.json`.

- [ ] **Step 1: Write the failing tests** (every block test carried over, under the new command name):
  - `writes each package's owned files and records them in stack.files.json`.
  - `rewrites a recorded file that differs`; `--check names it and writes nothing`.
  - `refuses an existing file it has no record of, names it, and writes nothing at all`: ``src/x.ts exists and the stack does not own it: move your code out of it or delete it, then run `stack sync`.``
  - `deletes a recorded file whose package is gone, drops its record entry, and says so`: `deleted src/x.ts (@scope/gone)`.
  - `leaves every file the record does not name alone`, the package's own scaffold included.
  - `refuses two packages owning one path, naming both`.
  - `--check fails on a stale or missing stack.files.json`.
- [ ] **Step 2: Run `pnpm --filter @wwchen/stack test sync`**: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the gate**: green.
- [ ] **Step 5: Commit** `feat(stack)!: stack sync writes and records the files packages own`.

### Task 5: `@wwchen/stack-db` takes the database's code and commands

**Files:**
- Create: `packages/db/` (layout per Global Constraints), `packages/db/src/cli/context.ts`, `packages/db/src/stack.ts`
- Move: `packages/stack/src/db/**` → `packages/db/src/**`; `packages/stack/src/cli/{neon,dev,run,db}.ts` → `packages/db/src/cli/`; their tests and fixtures (`cli-neon`, `cli-dev`, `cli-run`, `db-*`, `empty-database`, `migration-status`, `schema-changes`, and the database's halves of `health`, `doctor`, `vercel-build` and `fake-cli`) → `packages/db/test/`
- Modify: `packages/stack/src/cli/{builtin,context}.ts`; `packages/stack/src/env/testing.ts` and a new `packages/stack/src/testing/isolate.ts` (the `./testing/isolate` export), which the Vitest preset loads; `packages/stack/package.json` (exports lose `./db*`; peers lose `drizzle-kit` and PGlite; `drizzle-orm` becomes optional, for connections); `packages/auth` (peer `@wwchen/stack-db`; `users.ts` imports `@wwchen/stack-db/branches`); the template's imports (`@wwchen/stack-db`, `/env`, `/testing`) and `package.json.jinja` (`@wwchen/stack-db`); `scripts/sync-pins.mjs` (pins from every `packages/*/package.json`'s dependencies and peers); `.github/workflows/release.yml` (`for name in notify stack db auth infra upgrade`); `release-please-config.json` (`packages/db/package.json`); `docs/runbook.md` §8 (db joins the placeholder list)
- Test: `packages/stack/test/boundary.test.ts`, `packages/db/test/boundary.test.ts`, `packages/stack/test/{toolchain,workflows}.test.ts`

**Interfaces:**
- `@wwchen/stack-db` exports `.`, `./env`, `./health`, `./branches`, `./testing`, `./stack`. Peers: `@wwchen/stack`, `drizzle-orm`, `drizzle-kit`, optional `@electric-sql/pglite` and `@electric-sql/pglite-socket`. Dependencies: `pg`, `@vercel/functions`, `zod`. `files`: `dist`, `blocks`, `files`.
- `type DbCli = CommandContext & { sql(url: string, statement: string): Promise<Record<string, unknown>[]>; startLocalDatabase(dataDir: string): Promise<LocalDatabase>; username: string; execPath: string }`, and `dbCli(ctx: CommandContext, overrides?: Partial<DbCli>): DbCli`. Each command takes a `DbCli`; tests pass fakes through `overrides`.
- Its factory gives `with-neon`, `dev`, `dev-setup`, `run`, `neon`, `db:check`, `db:generate`, `db:upgrade`; `buildSteps: [migrate]`; `doctorChecks: [databaseChecks]`; `checks: [{ name: "db:check", … }]`.
- The core's `CliDeps` keeps `env`, `exec`, `cwd`, `log`, `error`, `importModule`; its built-in package gives `sync` and its blocks, and nothing of the database.

- [ ] **Step 1: Extend the core's boundary test** (no `pg`, `drizzle-kit` or `@electric-sql/*` import in `src/`; `drizzle-orm` only under `src/connections/`; no export named `./db` or `./db/*`), and write db's (`./stack` loads neither `pg` nor `drizzle-orm`). Update `toolchain` (pins from every package) and `workflows` (publish order). Run: FAIL.
- [ ] **Step 2: Move the code and tests; build `DbCli`; write db's factory; repoint the template, auth and the release files.**
- [ ] **Step 3: Run the gate**: green; every moved test passes in `packages/db`; `examples/basic`'s `stack` usage lists the database commands under `@wwchen/stack-db`.
- [ ] **Step 4: Commit** `feat(db)!: move the database into @wwchen/stack-db`.

### Task 6: The generated modules

**Files:**
- Create: `packages/stack/src/cli/generate.ts` (replacing Task 4's stub), `packages/stack/files/src/app/api/health/route.ts`, `packages/stack/files/next.config.ts`
- Modify: `packages/stack/src/cli/builtin.ts` (`runtime.env = { from: "@wwchen/stack/env", name: "coreEnv" }`; `files` lists the two files above), `packages/stack/package.json` (`files` gains `files`), `packages/stack/src/next/config.ts`, `packages/stack/src/configs/vitest.ts`, `packages/auth/src/env.ts`, `packages/db/src/health.ts`, `packages/db/src/stack.ts` (`runtime`), `template/tests/integration/routes.test.ts.jinja` (the health route reads `@/stack/health`, not `@/lib/db`)
- Delete from the template: `src/app/api/health/route.ts` and `next.config.ts`, which the core now owns
- Test: `packages/stack/test/generate.test.ts`, `packages/stack/test/next-config.test.ts`, `packages/stack/test/configs.test.ts`, `packages/db/test/health.test.ts`

**Interfaces:**
- Produces `generatedModules(packages: readonly StackPackage[]): Output[]`, owner `@wwchen/stack`, at `GENERATED`'s paths. Each starts with ``// Owned by @wwchen/stack: `stack sync` writes this file from the packages in package.json.``
  - `src/stack/env.ts`: one import per `runtime.env`, then `export const fragments = [coreEnv, …] as const;` in package order.
  - `src/stack/health.ts`: `import type { HealthCheck } from "@wwchen/stack";`, one import per `runtime.health`, `type HealthEnv = Parameters<typeof a>[0] & …;`, then `export const healthChecks = (env: HealthEnv): HealthCheck[] => [a(env), …];`. With no check: `export const healthChecks = (_env: object): HealthCheck[] => [];`.
  - `src/stack/next.ts`: `export const tracing: Record<string, string[]> = { … };`, each route's globs concatenated in package order without repeats; `{}` with none.
- `withStack(appConfig, opts: WithStackOptions & { tracing?: Record<string, string[]> })` merges `tracing` into `outputFileTracingIncludes` and names no folder itself.
- `stackVitestConfig(overrides, options: { root?: string; fragments?: readonly EnvFragment[] })` sets `test.env` to `{ TZ: "UTC", ...each fragment's testValues, ...the app's env }`.
- `authEnv.testValues = { BETTER_AUTH_SECRET: "test-only-better-auth-secret-not-a-real-secret" }`; `authTestEnv` goes.
- `databaseCheck(env: { DATABASE_URL: string; NODE_ENV?: string }, opts?: { migrationsFolder?: string }): HealthCheck` creates one pool (`max: 1`; PGlite when not production and the URL is loopback) on its first probe and reuses it.
- db's `runtime`: `env: { from: "@wwchen/stack-db/env", name: "dbEnv" }`, `health: { from: "@wwchen/stack-db/health", name: "databaseCheck" }`, `tracing: { "/api/health": ["./drizzle/**"] }`. Auth's: `env: { from: "@wwchen/stack-auth/env", name: "authEnv" }`. Notify's: `env: { from: "@wwchen/stack-notify", name: "notifyEnv" }`.
- The core's owned files: the health route (`healthRoute({ token: env.HEALTH_TOKEN, checks: healthChecks(env) })`, importing `@/lib/env` and `@/stack/health`, `dynamic = "force-dynamic"`) and `next.config.ts` (`withStack(appConfig, { tracing })`, importing `./next.config.app.ts` and `./src/stack/next.ts`).

- [ ] **Step 1: Write the failing tests**: exact text of each module for the core alone and for core, db, notify and auth; each module equal to the repo's Biome formatting it (`biome format --stdin-file-path=<path>` with the stack's `configs/biome.json`); tracing merged without repeats; `withStack` adds no tracing without `tracing`; `stackVitestConfig` merges test values with the app's winning; `databaseCheck` opens no pool before a probe, one across two probes, and reports `{ db: "down", migrations: "unknown" }` when connecting fails.
- [ ] **Step 2: Run `pnpm -r test`**: the new tests FAIL.
- [ ] **Step 3: Implement**, with `syncCommand` writing `generatedModules`.
- [ ] **Step 4: Run the gate**: green; `examples/basic`'s `stack.files.json` records the health route, `next.config.ts` and the three modules.
- [ ] **Step 5: Commit** `feat!: stack sync generates the app's env, health and tracing modules`.

### Task 7: `stack check`

**Files:**
- Create: `packages/stack/src/cli/check.ts`
- Modify: `packages/stack/src/cli/builtin.ts` (command `check`), `.github/workflows/app-ci.yml`
- Test: `packages/stack/test/check.test.ts`, `packages/stack/test/workflows.test.ts`

**Interfaces:**
- Produces `checkCommand: Command`: runs `sync --check`, then every package's `checks` in package order, all of them even after a failure, printing `<package>: <check>: <message>` for each failure; exit 1 if any failed.
- `app-ci.yml`'s gate job runs `pnpm exec stack check` in place of `stack db:check` and `stack sync --check`.

- [ ] **Step 1: Write the failing tests**: passes when everything passes; a stale sync fails it; two failing checks are both named; a check after a failing one still runs; the workflow test expects the one step.
- [ ] **Step 2: Run them**: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run them**: PASS.
- [ ] **Step 5: Commit** `feat(stack): stack check runs sync --check and every package's checks`.

### Task 8: The template on generated modules and owned files

**Files:**
- Modify: `template/src/lib/env.ts` (`fragments` from `../stack/env.ts`; the schema loses `ALLOW_REMOTE_DATABASE` and `ENV_FILE`, which `dbEnv` gains here), `packages/db/src/env.ts`, `template/vitest.config.ts`, `template/renovate.json`, `template/{% if … %}pnpm-workspace.yaml{% endif %}`, `copier.yml` (its comments on what the template owns), `packages/stack/src/cli/builtin.ts` and `packages/auth/src/stack.ts` (`files`), `packages/auth/package.json` and `packages/db/package.json` (`files` gains `files`)
- Move out of the template into packages' `files/`: `.claude/rules/stack-ui.md` (core); `.claude/rules/stack-database.md` (db); `src/proxy.ts`, `src/app/api/auth/[...all]/route.ts`, `src/app/(auth)/actions.ts` (auth). Each file's first comment says ``Owned by <package>: `stack sync` writes this file.``
- Test: `packages/stack/test/{copier-tasks,copier-update,toolchain}.test.ts`, `packages/db/test/env.test.ts`

**Interfaces:**
- `template/vitest.config.ts`: `stackVitestConfig({ test: { setupFiles: ["tests/setup/next-runtime.ts"] } }, { fragments })`.
- `template/renovate.json`'s first rule matches `"/^@wwchen\\/stack/"` in place of the four names; `pnpm-workspace.yaml`'s `minimumReleaseAgeExclude` lists `"@wwchen/*"` and `"@lew-ds/*"`.

- [ ] **Step 1: Update the template tests** to expect these files, and `dbEnv` to parse the two variables; run them: FAIL.
- [ ] **Step 2: Make the changes.**
- [ ] **Step 3: Run the gate**: green; `examples/basic` has `stack.files.json` and `src/stack/*.ts`, and a second `pnpm example` leaves `git status` unchanged.
- [ ] **Step 4: Commit** `feat(template)!: packages from package.json, files from stack sync`.

### Task 9: The database's blocks

**Files:**
- Create: `packages/db/blocks/{AGENTS.md,CLAUDE.md,env.example,gitignore}`
- Modify: `packages/stack/blocks/*` (the database's text out), `packages/db/src/stack.ts` (`blocks`)
- Test: `packages/stack/test/agent-rules.test.ts`, `packages/stack/test/boundary.test.ts`, `packages/db/test/agent-rules.test.ts`

**Interfaces:**
- Out of the core's blocks into db's: the command rows (Neon dev branch and `with-neon`, `dev --pglite`, `run`, migrate, `db:generate`, `neon seed`, `neon reset-preview`), "Local dev runs on a Neon dev branch", "One connection on PGlite", the database rules section, the production-database and dev-data security rules, "Never edit a generated migration by hand", the `.env.example` lines for `DATABASE_URL`, `DATABASE_URL_UNPOOLED`, `PRODUCTION_DATABASE_HOST`, `ALLOW_REMOTE_DATABASE` and `ENV_FILE`, and the `.gitignore` lines `.neon`, `.pglite/`, `.pglite.lock` and `.local-db/`.

- [ ] **Step 1: Write the failing tests**: the core's boundary test finds no `DATABASE_URL` in `src/`, `blocks/`, `configs/` or `files/`; the core's blocks contain none of `PGlite`, `Neon`, `migration`, `.local-db`; db's contain each line above.
- [ ] **Step 2: Run them**: FAIL.
- [ ] **Step 3: Split the blocks.**
- [ ] **Step 4: Run the gate**: green.
- [ ] **Step 5: Commit** `feat(db): the database's agent rules, variables and ignores`.

### Task 10: Create-time questions, and `examples/minimal` from the template

**Files:**
- Modify: `copier.yml` (questions `database`, `sign_in` with `when: "{{ database }}"`, `mail` with `when: "{{ not sign_in }}"` and default `"{{ sign_in }}"`, `google_sign_in` with `when: "{{ sign_in }}"`; `_exclude` entries per answer; `stack.config.ts` only with `sign_in`; the `db:upgrade` task only with `database`), `template/package.json.jinja`, `template/src/app/(app)/layout.tsx` → `.jinja`, `template/src/app/(app)/page.tsx` → `.jinja`, `template/src/components/welcome.tsx` (its user optional), `scripts/render-example.mjs` (renders `basic` and `minimal`), root `package.json` (`example` syncs both)
- Delete: the hand-written `examples/minimal/`
- Test: `packages/stack/test/example.test.ts` (both rendered), `packages/stack/test/copier-tasks.test.ts`

**Interfaces:**
- `examples/minimal`'s answers: `{ app_name: "Minimal", app_slug: "minimal", database: false, sign_in: false, mail: false, cron_route: false, stack_version: "workspace:*" }`. `examples/basic`'s: today's, with `database`, `sign_in` and `mail` true.
- Without `database`: no `src/lib/db.ts`, `src/db/`, `drizzle.config.ts`, `drizzle/`, `db/seed.ts`, database scripts, `drizzle-orm`, `pg`, PGlite or `@wwchen/stack-db`, and `dev` is `next dev`. Without `sign_in`: none of auth's scaffold files or tests, and a plain `(app)` layout and page. Without `mail`: no `src/lib/mail.ts` or `@wwchen/stack-notify`.

- [ ] **Step 1: Update the tests** (both examples rendered; `examples/minimal/package.json` lists `@wwchen/stack` and `@wwchen/stack-infra` and no other stack package); run them: FAIL.
- [ ] **Step 2: Make the changes.**
- [ ] **Step 3: Run the gate**: green, with `examples/minimal` linted, typechecked, tested and built by `pnpm -r`.
- [ ] **Step 4: Commit** `feat(template): create an app without a database, sign-in or mail`.

### Task 11: The litmus

**Files:**
- Create: `packages/stack/test/litmus.test.ts`

**Interfaces:**
- Consumes: `runCli` from `packages/stack/src/cli/index.ts`, run in-process with `cwd` at an example and a recording `exec`; for `stack doctor`, a fake `vercel` like `packages/infra/test/helpers/context.ts`'s.

- [ ] **Step 1: Write the tests**:
  - `vercel-build on Preview and on Production runs next build and nothing before it` (`VERCEL_ENV` each; the recorded calls are exactly `pnpm exec next build`).
  - `stack doctor exits 0 with no database finding`, against a project holding the core's variables only.
  - `stack check passes`.
  - `the blocks, .env.example and stack.files.json name no database, sign-in or mail` (no `@wwchen/stack-db`, `-auth` or `-notify` marker or owner; no `DATABASE_URL`, `.neon`, `BETTER_AUTH_SECRET` or `RESEND_API_KEY`).
  - `stack with no command lists no database or user command`.
  - `in examples/basic, the database's migrate step runs before next build`.
- [ ] **Step 2: Run `pnpm --filter @wwchen/stack test litmus`**: PASS. A failure is a defect in an earlier task: fix it there, never in the test.
- [ ] **Step 3: Commit** `test: the core-and-infra app builds, deploys and checks clean`.

### Task 12: The 0.11 codemod

**Files:**
- Create: `packages/upgrade/src/release-0-11/{index,db-imports,stack-config,env,vitest-config,owned-files,scripts}.ts`; fixtures `packages/upgrade/test/fixtures/release-0-11/{template-shaped,custom-shaped,already-upgraded}/` and `expected/`
- Modify: `packages/upgrade/src/index.ts` (0.10's step, then 0.11's), `packages/upgrade/src/modules.ts` (`DB = "@wwchen/stack-db"`), `packages/upgrade/src/suite.ts`
- Test: `packages/upgrade/test/release-0-11.test.ts`

**Interfaces:**
- Consumes: 0.10's helpers (`syntax.ts`, `editFile`, `addPackages`, the to-do report) and the paths in Tasks 5, 6 and 8.
- `env.ts`'s `fragments: [coreEnv, dbEnv, …]` becomes the generated `fragments`; a `connectionsEnv` in the list stays, as `fragments: [...fragments, connectionsEnv]`, because connections is in the core and no package contributes it.
- Owned paths it adopts: `src/app/api/health/route.ts`, `next.config.ts`, `.claude/rules/stack-ui.md` (core); `.claude/rules/stack-database.md` (db); `src/proxy.ts`, `src/app/api/auth/[...all]/route.ts`, `src/app/(auth)/actions.ts` (auth, when the app depends on it). A file there whose first three lines contain `Owned by @wwchen/stack` is recorded to its package in `stack.files.json`; any other is printed as `<path>:1: stack sync writes this file: move your code out of it or delete it, then run stack sync`.

- [ ] **Step 1: Write the failing tests**:
  - `moves @wwchen/stack/db, /db/env, /db/branches and /db/testing imports to @wwchen/stack-db`.
  - `adds @wwchen/stack-db at the stack's version when the app uses the database, and not otherwise`.
  - `rewrites stack.config.ts to settings, keeping auth's loader`; `deletes stack.config.ts when no package needs settings`.
  - `env.ts takes the generated fragments, keeps connectionsEnv, and drops ALLOW_REMOTE_DATABASE and ENV_FILE`.
  - `vitest.config.ts passes fragments and drops authTestEnv`.
  - `records each stack-owned file in stack.files.json and prints any other file at an owned path`.
  - `rewrites stack sync-blocks to stack sync in package.json scripts`.
  - `a file with conflict markers is a to-do and is not parsed`.
  - `each fixture matches expected/, and a second run changes nothing`.
- [ ] **Step 2: Run `pnpm --filter @wwchen/stack-upgrade test release-0-11`**: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run every upgrade test**: PASS.
- [ ] **Step 5: Commit** `feat(upgrade): carry an app from 0.10 to 0.11`.

### Task 13: Docs, review and the pull request

**Files:**
- Modify: `README.md`, `packages/*/README.md`, `packages/db/README.md` (what an app writes when it adds the database later: `src/lib/db.ts`, `src/db/schema.ts`, `drizzle.config.ts`), `docs/upgrading.md` (a 0.11 section: what the codemod rewrites, what it leaves, `stack sync`, `stack check`), `docs/runbook.md` (§1 for the questions; §4 for `stack sync` in an adopted app)

- [ ] **Step 1: Write the docs.** Run `node scripts/check-wraps.mjs`: clean.
- [ ] **Step 2: Run the gate**: green.
- [ ] **Step 3: Whole-branch review** by a fresh reviewer on the most capable model, given the spec, this plan and `git diff main...`. Fix what it confirms; run the gate again.
- [ ] **Step 4: Push and open the PR** titled `feat!: take an app's packages from package.json and move the database into stack-db`. Its description: a few bullets of what changed; for the person merging, publish `@wwchen/stack-db`'s placeholder and add its trusted publisher (runbook §8) right before merging the 0.11 release PR, and release 0.10.1 first.
