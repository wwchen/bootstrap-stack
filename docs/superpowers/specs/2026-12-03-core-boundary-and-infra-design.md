# The core's boundary, and the infra package

Date: 2026-12-03 · Status: approved · Roadmap: `2026-12-03-suite-roadmap.md`, steps 1 (its remainder) and 2

## Intent

The roadmap's rule is that a package may depend on the core and on other packages' interfaces, never the reverse, and that the core knows no optional package. Today the core breaks it: it depends on `@wwchen/stack-auth` and `@wwchen/stack-notify`, its API handler reads `StackAuth` and checks `role`, its CLI holds the user commands, and its env schema names auth's and mail's variables. No app can install the core without Better Auth.

This design gives the core a small set of contracts that packages fill, has each app compose its packages in one typed file, frees the core of auth and notify, and moves the Vercel build and audit into `@wwchen/stack-infra`. After it, a package's integration with the core is a value the app imports and hands over, never a convention the core goes looking for.

## Goals

- The core imports no `@wwchen/stack-*` package and no package's third-party library (`better-auth`, `resend`), in any dependency section or any source file. A test fails the build otherwise.
- The core never reads another package's files, names, manifests or the app's files by a path convention for anything this design moves. Every integration reaches the core as a typed value the app passes in.
- `user:create` and `user:role`, auth's env variables and auth's agent rules move to `@wwchen/stack-auth`; mail's env variables move to `@wwchen/stack-notify`.
- `@wwchen/stack-infra` holds `vercel-build` and `doctor`. It runs the build steps and doctor checks packages contribute, and knows nothing of databases.
- Every existing app moves in one upgrade, by one codemod. Anything it cannot rewrite it names, file and line; nothing is left silently.

## Non-goals

- Extracting `stack-db` (roadmap step 3), `stack-fe` (step 4) or `stack-connections` (step 5). Their code stays in the core, but where this design touches it, it is shaped as that future package's contribution, so each later step only moves files.
- Copier questions per optional package and the anonymous static site (step 3).
- Assume-roles for lower environments.
- Moving GitHub workflows into npm: they cannot ship there. CI (`app-ci.yml`, called by tag), `copier-update.yml` and `renovate.json` stay in this repository and the template.

## Anti-goals

- The core importing any package, type-only imports included.
- A package reaching into another package's internals or `dist/` paths; only its public exports.
- The core or a package finding app code by a path convention (`src/lib/auth.ts`) for anything this design moves. The app passes a loader.
- A contract that names a domain concept of a package: no user, role, session shape, database, migration or mail in the core's types.
- Silent failure: a package installed but not composed, or two packages claiming one command, never quietly does nothing or picks a winner.

## Approaches

1. **Discovery from `package.json`.** Each package declares its commands and build steps in a `stack` field; the core scans the app's dependencies for `@wwchen/stack-*` and reads their manifests. No app file changes when a package is added. Rejected: the core would know a naming convention and another package's manifest format, and the manifest's module paths are strings nothing type-checks. That is a leak.
2. **The app composes its packages in `stack.config.ts`** (chosen, the owner's pick). The app imports each package's `/stack` entry and lists it. The core reads one file and never names another package; the compiler checks every package against the core's contract. Cost: one line per package in a scaffold-once file.
3. **No host: each package ships its own CLI**, with build steps chained in `vercel.json`. Rejected: `vercel.json` is the app's, so every new build step is a hand edit in every app, and the roadmap's single `stack` command goes.

## The contracts

The core exports these and nothing more for integration. None names a package or a domain concept.

```ts
// @wwchen/stack: integration contracts
export type CommandContext = {
  cwd: string;
  env: Env;
  exec(command: string, args: string[], options?: ExecOptions): Promise<ExecResult>;
  log(message: string): void;
  error(message: string): void;
  packages: readonly StackPackage[]; // every composed package, the built-in one first
};
export type Command = (ctx: CommandContext, args: string[]) => Promise<number>; // the exit code

export type BuildStep = { name: string; run(ctx: CommandContext): Promise<void> }; // before `next build`; a throw fails the build
export type DoctorCheck = (facts: DoctorFacts) => Promise<Finding[]>;            // facts: the linked Vercel project's metadata, never secret values

export type StackPackage = {
  name: string;
  commands?: Record<string, () => Promise<Command>>; // loaded only when that command runs
  buildSteps?: BuildStep[];
  doctorChecks?: DoctorCheck[];
  blocks?: { file: "CLAUDE.md" | "AGENTS.md" | ".env.example" | ".gitignore"; source: URL }[]; // marked blocks `sync-blocks` writes
};
export function defineStack(config: { packages: StackPackage[] }): StackConfig;

// Runtime, wired in app code
export type GateResult<P> = { ok: true; principal: P } | { ok: false; status: 401 | 404 };
export type Gate<P> = (headers: Headers) => Promise<GateResult<P>>;
export type HealthCheck = { name: string; check(): Promise<Record<string, string>> }; // its fields join the response
export type EnvFragment = { schema: ZodRawShape; productionRequired?: readonly string[]; groups?: Record<string, readonly string[]>; buildPlaceholders?: Record<string, string> };
```

- `Gate` returns a result instead of throwing the core's `ApiError`, so a package that implements one needs nothing from the core at runtime. `apiHandler` turns `401` into its `unauthenticated` envelope and `404` into `not_found`; which caller gets which is the gate's decision alone.
- `EnvFragment` is structural. `@wwchen/stack-notify` exports one as a plain object and keeps its rule of depending on no stack package.
- `StackPackage` is what a package's `/stack` entry `satisfies`; that type-only import is the one place a package names the core, and it points the allowed way. `@wwchen/stack-notify` exports its `/stack` value structurally, with no import, and keeps depending on no stack package.

## How the pieces meet

### The app's composition

```ts
// app: stack.config.ts (scaffolded once; one line per package)
import { defineStack } from "@wwchen/stack";
import { infra } from "@wwchen/stack-infra/stack";
import { authCommands } from "@wwchen/stack-auth/stack";
import { notify } from "@wwchen/stack-notify/stack";

export default defineStack({
  packages: [
    infra(),
    notify(),
    authCommands({ auth: () => import("./src/lib/auth.ts").then((m) => m.auth) }),
  ],
});
```

- A package that needs app code takes a loader in its factory. The app says where its auth object is; no package assumes `src/lib/auth.ts`.
- `user:create` and `user:role` reach the database the way they do today (the dev branch, or the shared preview branch with `--preview`, then `.env`, then the app's auth object), through a public function of the core's db module, `databaseEnv(ctx, { preview })`, which returns the variables to set before the loader runs. Auth imports it from the core's public `./db/branches` export, the allowed direction (never `./db`, which the app's runtime bundles); step 3 re-points that import to `stack-db`, which auth then takes as an optional peer.
- The core's own commands (`sync-blocks`, and until step 3 the database, Neon, `dev` and `run` commands and the migrate build step) are a built-in `StackPackage` the host always includes. Step 3 moves that part into `stack-db`'s package unchanged.

### The CLI host

- `stack <command>` loads `stack.config.ts` from the working directory with Node's type stripping (as it loads app files today), merges the built-in package and the composed ones, and runs the command's loader.
- Two packages that name one command: the host refuses to run anything and names both packages. Never last-wins.
- An unknown command prints usage listing every command and which package gives it.
- No `stack.config.ts`: the host runs only the built-in commands and says, once, that the app composes no packages.
- `CommandContext` is the six fields above; `packages` is how infra's commands reach the build steps and doctor checks the other packages contribute. The database, PGlite and `sql` helpers the current `Cli` carries are the built-in package's own (step 3 moves them with it); they are not on the context.

### The build (`@wwchen/stack-infra`)

- `stack vercel-build` is infra's command. It runs every composed package's `buildSteps` in config order (the built-in package first), then `next build`. A step that throws fails the build with the step's name.
- The migrate step, with its Preview/Production rules and its refusal of production's endpoint on a preview, is the built-in package's build step today and `stack-db`'s in step 3. Infra never sees a database URL.
- `stack doctor` is infra's command. Infra checks the framework preset and its own variables, then runs each package's `doctorChecks` and prints all findings, errors first. Each package checks its own variables: the database ones are the built-in package's, `BETTER_AUTH_SECRET` and `GOOGLE_CLIENT_SECRET` auth's, `RESEND_API_KEY` notify's, `TOKEN_ENCRYPTION_KEY` the built-in package's (connections, until step 5). The core's doctor names none of them.
- `vercel.json` keeps `"buildCommand": "pnpm exec stack vercel-build"`; the command now resolves to infra through the host.

### Requests

```ts
// app: src/lib/api.ts
import { apiHandler } from "@wwchen/stack/next";
import { auth } from "./auth.ts";
export const api = (label: string, opts?: { admin?: boolean }) => (fn) =>
  apiHandler({ label, gate: auth.gate({ admin: opts?.admin }) }, fn);
```

- `apiHandler({ label, gate }, fn)`: `fn(req, ctx, principal)`, the principal in the place `session` holds today and typed by the gate. The core never reads `role`; auth's gate answers `404` to a signed-in non-admin and `401` to no session.
- `healthRoute({ token, checks })`: checks run only with the bearer token, as today; the answer stays 200 for liveness. Each check's fields join the response, so its shape is unchanged for monitors: `databaseCheck(db, { migrationsFolder })` returns `{ db, migrations }` exactly as today (`migrations: "unknown"` while the database is down). It is exported from the core's db module and moves to `stack-db` in step 3.

### Env

- `defineEnv({ fragments, schema, productionRequired, groups })` merges fragments, then the app's own; a name defined twice is an error at startup naming both sources.
- The core's fragment: `NODE_ENV`, `APP_URL`, `CRON_SECRET`, `HEALTH_TOKEN`, `TRUSTED_PROXY_HOPS`, `LOG_LEVEL`.
- `dbEnv` (core's db module until step 3, at the light `./db/env` export so `env.ts` loads no database driver): `DATABASE_URL`, `DATABASE_URL_UNPOOLED`, `PRODUCTION_DATABASE_HOST`, with `DATABASE_URL`'s build placeholder as `buildPlaceholders`. `defineEnv` no longer names `DATABASE_URL`.
- `connectionsEnv` (core until step 5, at `./connections/env`): `TOKEN_ENCRYPTION_KEY`.
- `authEnv` (`@wwchen/stack-auth`): `BETTER_AUTH_SECRET`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, the `google` group.
- `notifyEnv` (`@wwchen/stack-notify`): `RESEND_API_KEY`, `EMAIL_FROM`, `MAGIC_LINK_SINK_PATH`.
- Test defaults follow their variables: the core's Vitest config sets only the core's; `authTestEnv` (auth) supplies `BETTER_AUTH_SECRET`, and the template's `vitest.config.ts` passes it in.

### Agent rules

- `sync-blocks` writes each composed package's `blocks` as its own marked block, in all four files it manages (`CLAUDE.md`, `AGENTS.md`, `.env.example`, `.gitignore`).
- Everything in the core's blocks that names auth or mail moves to that package's block: the Stack line's Better Auth and Resend, the sign-in, session and magic-link security rules, "every user has an email", "everyone signs in by email; sign-in never creates a user", the user commands' rows, auth's and mail's `.env.example` lines and `.magic-links.log` in `.gitignore`. An app that composes neither is told nothing about sign-in.
- `sync-blocks --check` fails when a composed package's block is missing or stale, and when a block is present for a package the app no longer composes.

### Connections (until step 5)

- `safeNext` and `clientIp` move to the core's `http` module: they guard a redirect path and read a request's address, neither is auth's, and `clientIp`'s `TRUSTED_PROXY_HOPS` is the core's. `@wwchen/stack-auth` imports them from the core.
- `connections/table.ts` takes the user table structurally (a table with a uuid `id` column) instead of `AuthTables`.

## Dependency changes

| Package | Before | After |
|---|---|---|
| `@wwchen/stack` | depends on stack-auth, stack-notify | no `@wwchen/stack-*` in any section |
| `@wwchen/stack-auth` | stack-notify | stack-notify, and the core as a peer (for `StackPackage`, `safeNext`, `CommandContext`) |
| `@wwchen/stack-notify` | none | none |
| `@wwchen/stack-infra` | new | the core as a peer |

The release workflow publishes in dependency order: notify, the core, then auth and infra (it publishes notify, auth, the core today). `@wwchen/stack-infra` and `@wwchen/stack-upgrade` join release-please's `extra-files` and the publish list; their trusted-publisher setup follows the runbook's one-time step.

## Moving apps

One breaking release. No table changes, so no deploy ordering.

- The codemod leaves the core: it is the one tool whose job is to know every package, so it may name them. It becomes `@wwchen/stack-upgrade`, never installed in an app and run as `pnpm dlx @wwchen/stack-upgrade@<version>` by the copier-update workflow (and by hand). `stack migrate-suite` and its package list leave the core with it.
- This release's edits: write `stack.config.ts` composing infra, notify and auth (each only when the app depends on it); add `@wwchen/stack-infra` to `package.json`; rewrite `env.ts` to fragments; rewrite every `apiHandler({ auth: X, admin?, … }, fn)` object-literal call, in any file, to `gate: X.gate({ admin })`; rewrite `healthRoute({ db, … })` to `checks: [databaseCheck(db)]`; pass `authTestEnv` in `vitest.config.ts`; run `sync-blocks`. Edits are made on the TypeScript syntax tree, never by text search; a call or file in any other shape is printed as a line to do by hand, naming the file and line, and the upgrade PR lists them.
- The copier-update workflow's `requiresDeployed` stop applies as usual: the release's notes say the codemod runs in the upgrade PR.
- `docs/upgrading.md` gets this release's section.

## Enforcement

- A test reads the core's `package.json` and fails on any `@wwchen/stack-*` key in any dependency section.
- A test scans the core's `src/` for imports of `@wwchen/stack-*`, `better-auth` and `resend` and fails on any.
- A test scans the core's `src/`, `blocks/` and `configs/` for auth's and notify's variable names (`BETTER_AUTH_SECRET`, `GOOGLE_CLIENT_`, `RESEND_API_KEY`, `EMAIL_FROM`, `MAGIC_LINK_SINK_PATH`) and fails on any.
- Each package's `/stack` entry is checked by `satisfies StackPackage` under `pnpm typecheck`.
- Host tests: a command clash refuses and names both packages; an unknown command lists commands with their packages; no config runs built-ins only.
- `apiHandler` tests use a fake `Gate`; no test of the core constructs a `StackAuth`.
- The codemod changes nothing in the example CI renders fresh from the template, so the template and the codemod agree.

## Left to the builder

- File layout inside each package, and the names of the factories (`infra()`, `authCommands()`) and of `auth.gate`.
- `DoctorFacts` and `Finding`'s exact fields, taken from today's `doctor.ts`.
- How the host type-strips `stack.config.ts` (the mechanism `importApp` uses today is expected to serve).
- The order of the tasks, provided the enforcement tests land with the change they guard.
