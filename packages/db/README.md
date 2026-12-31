# @wwchen/stack-db

The database for an app on [`@wwchen/stack`](../stack): Postgres on Neon through Drizzle, its variables, test databases, and the `stack` commands that work on Neon branches and migrations.

Peers: [`@wwchen/stack`](../stack), at this package's version, and `drizzle-orm` and `drizzle-kit` at exact pins. `@electric-sql/pglite` and `@electric-sql/pglite-socket` are optional peers, for tests and `stack dev --pglite`.

Listing `@wwchen/stack-db` in the app's `package.json` composes it: `@wwchen/stack-db/stack`'s default export is its factory, and it takes no settings.

## Entry points

| Import | What it gives you |
|---|---|
| `@wwchen/stack-db` | `createDb` (the pooled client), `migrationStatus`, `databaseCheck(env)`, the dev-database guard that refuses production (`assertDevDatabase`), `explicitSslMode` |
| `@wwchen/stack-db/env` | `dbEnv`: `DATABASE_URL` (required in production, a placeholder during a build), `DATABASE_URL_UNPOOLED`, `PRODUCTION_DATABASE_HOST`, and the opt-ins `ALLOW_REMOTE_DATABASE` and `ENV_FILE` that `src/lib/db.ts` and `drizzle.config.ts` read |
| `@wwchen/stack-db/health` | `databaseCheck(env, { migrationsFolder })`: the database's `HealthCheck` for `healthRoute`, on its own one-connection pool opened at the first probe (`db` up or down, `migrations` applied, pending or unknown) |
| `@wwchen/stack-db/branches` | `databaseEnv(ctx, { preview })`, for a package's `stack` command that reaches the app's database: your Neon dev branch's connection variables (nothing when `DATABASE_URL` or `ENV_FILE` already names one), or with `preview` the shared `preview` branch's; and `productionEnv(ctx)`, the same variables for production (the project's default branch), for a deliberate production step; `linkedNeonProject(cwd)`, the project the folder's `.neon` names, if any; never part of the app's runtime |
| `@wwchen/stack-db/target` | the guard's parts: `assertDevDatabase`, `isLoopbackUrl`, `endpointOf` (a Neon endpoint, the same for its pooled and direct hosts), `productionHostOf` (`PRODUCTION_DATABASE_HOST` read as a host: a bare host, host:port, a trailing dot or a connection string) and `namesHostInQuery` (a `?host=` or `?hostaddr=` that overrides the URL's host, which the guard refuses). The guard also refuses a URL with no host, which pg takes from `PGHOST` |
| `@wwchen/stack-db/testing` | test databases: PGlite by default, a real Postgres when `TEST_DATABASE_URL` is set |

## Commands

| Command | Does |
|---|---|
| `stack dev-setup` | creates your Neon dev branch from `seed` and migrates it |
| `stack with-neon <cmd>` | runs `<cmd>` against your dev branch; refuses production, `seed` and `preview` |
| `stack dev [--pglite]` | `next dev` on your dev branch; `--pglite`: on PGlite in `.local-db/` (migrated, seeded once), no Neon |
| `stack run <script> [args]` | runs an app script with Node (type stripping) and the app's database and `.env`; `ENV_FILE` opts in to another |
| `stack neon seed` | rebuilds the `seed` branch (fake data) and runs the app's `db/seed.ts` |
| `stack neon reset-preview [--set-vercel]` | re-cuts the shared `preview` branch from `seed`; `--set-vercel` writes its URLs as Vercel's sensitive Preview `DATABASE_URL`/`DATABASE_URL_UNPOOLED` |
| `stack db:check` | fails when the app's `src/db/schema.ts` has changes `drizzle/` has no migration for; app CI runs it through `stack check` |
| `stack db:generate <name> [drizzle-kit flags]` | the app's `pnpm db:generate`: drizzle-kit generate under a snake_case name that says what the migration does (`stack_` names are the upgrade's) |
| `stack db:upgrade` | generates the migration for the suite's tables' changes into `drizzle/` as `stack_<version>`; Copier's task runs it after the upgrade |

It gives [`@wwchen/stack-infra`](../infra)'s commands their share: the `migrate` build step, which `stack vercel-build` runs before `next build` (a Preview or Production deployment migrates its own database, and a preview whose database URL is production's is refused; anything else does nothing), and `stack doctor`'s checks of the Neon integration and the database variables. The core checks its own secret (`CRON_SECRET`); [`@wwchen/stack-connections`](../connections) owns `TOKEN_ENCRYPTION_KEY`'s checks.

Every command reads the Neon project from the folder's `.neon` (`{"projectId": "…"}`, which `stack launch` writes and Git ignores; `docs/runbook.md`, §2, says why not a bare `neon link`) and from `NEON_PROJECT_ID` when there is no such file. When both are there and differ, `.neon` wins and the command says so, except `stack neon seed` and `stack neon reset-preview`, which delete branches and stop instead. Nothing in the package names a project or domain.

## What it adds to an app

- Commands: the table above.
- A build step, `migrate`, and `stack doctor`'s checks of the database variables and the Neon integration.
- `stack check`'s checks that the app has the files its commands read, one per file, each naming its file when it is missing: `drizzle.config.ts` and `src/db/schema.ts` (drizzle-kit, the migrate step, `dev-setup`, `db:generate`, `db:check` and `db:upgrade`), and `src/lib/db.ts` and `db/seed.ts` (`neon seed` and `dev --pglite`). They are the app's own code, which `stack sync` never writes: the template writes them for an app with a database, and the section below shows each.
- `stack check`'s `db:check`.
- A file it owns, written by `stack sync` and recorded in `stack.files.json`: `.claude/rules/stack-database.md`.
- Blocks in `AGENTS.md`, `CLAUDE.md`, `.gitignore` and `.env.example`.
- Its env fragment, `dbEnv`, in the generated `src/stack/env.ts` (the `fragments` the app's `defineEnv` takes), whose test values (a closed-port `DATABASE_URL` and a blank `DATABASE_URL_UNPOOLED`) reach the app's tests through `stackVitestConfig(…, { fragments })`; its `databaseCheck` in `src/stack/health.ts`, with the migrations folder the health route reads in `src/stack/next.ts`.

## In `stack launch`

The database brings to [`stack launch`](../infra/README.md#stack-launch) Neon's tool (`neon`, 9.23.0 or later); the app's Neon project, created in `aws-us-east-1` unless `--region` says otherwise (`--neon-org` and `--neon-project` answer its other questions) and written to `.neon`; the `seed` and `preview` branches, of which one that exists is never cut again; and `DATABASE_URL` and `DATABASE_URL_UNPOOLED` for Production and Preview, with `PRODUCTION_DATABASE_HOST` for all three environments. An app that has a database is never given a second one, and Preview is never given production's.

## Adding the database to an app created without one

The client, the schema, the drizzle-kit config and the seed are the app's own code, so `stack sync` does not write them, and `stack check` names each one that is missing. The template writes them for an app created with a database (`database: true`); for one created without, do this:

1. Add the dependencies to `package.json` and install: `@wwchen/stack-db` at the stack's version, `drizzle-orm` and `pg` in `dependencies`, and `drizzle-kit`, `@electric-sql/pglite` and `@electric-sql/pglite-socket` in `devDependencies`, at the exact versions the template's `package.json` names. Add the scripts `"db:generate": "stack db:generate"`, `"db:migrate": "stack with-neon drizzle-kit migrate"` and `"neon:seed": "stack neon seed"`, and make `dev` `stack with-neon next dev`.
2. Write `src/lib/db.ts`, the app's one client:

```ts
// Imported by the CLI with Node's type stripping: relative `.ts` imports only.
import { assertDevDatabase, createDb, isLoopbackUrl } from "@wwchen/stack-db";
import * as schema from "../db/schema.ts";
import { env } from "./env.ts";

// Local tooling refuses production's database unless a command opts in on purpose.
assertDevDatabase(env.DATABASE_URL, {
  nodeEnv: env.NODE_ENV,
  allowRemote: env.ALLOW_REMOTE_DATABASE,
  envFile: env.ENV_FILE,
  productionHost: env.PRODUCTION_DATABASE_HOST,
});

/** The app's one database client, on the pooled URL. Loopback outside production is PGlite. */
export const { db } = createDb({
  url: env.DATABASE_URL,
  schema,
  pglite: env.NODE_ENV !== "production" && isLoopbackUrl(env.DATABASE_URL),
});
```

3. Write `src/db/schema.ts`, which drizzle-kit reads. With no sign-in it holds the app's tables, each one exported (`export const widgets = pgTable("widgets", { … })`, with `pgTable` from `drizzle-orm/pg-core`); until there is one it is:

```ts
export {};
```

4. Write `drizzle.config.ts`:

```ts
import { loadEnvFile } from "@wwchen/stack/env";
import { assertDevDatabase, explicitSslMode, isLoopbackUrl } from "@wwchen/stack-db";
import { defineConfig } from "drizzle-kit";

// drizzle-kit is a standalone CLI: nothing else loads `.env` for it. Real variables (the ones `stack with-neon` and `stack vercel-build` set) always win over the file.
loadEnvFile();

// Migrations use the direct endpoint: Neon's pooled one (PgBouncer, transaction mode) cannot run them reliably. Never when DATABASE_URL is loopback, so a stray UNPOOLED in `.env` cannot send a local migrate to Neon. `drizzle-kit generate` needs no database at all.
const url = isLoopbackUrl(process.env.DATABASE_URL)
  ? process.env.DATABASE_URL
  : process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;

if (url) {
  assertDevDatabase(url, {
    nodeEnv: process.env.NODE_ENV,
    allowRemote: process.env.ALLOW_REMOTE_DATABASE,
    envFile: process.env.ENV_FILE,
    productionHost: process.env.PRODUCTION_DATABASE_HOST,
  });
}

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  schemaFilter: ["public"],
  // `sslmode=require` spelled out as the `verify-full` pg already applies, without its warning.
  ...(url ? { dbCredentials: { url: explicitSslMode(url) } } : {}),
  strict: true,
  verbose: true,
});
```

5. Write `drizzle/meta/_journal.json`, the empty history `db:generate` writes the first migration into (`{ "version": "7", "dialect": "postgresql", "entries": [] }`, as the template renders it for an app with a database and no sign-in), and `db/seed.ts`, whose default export takes the client and inserts the fixture rows `stack neon seed` loads:

```ts
// `stack neon seed` runs this against the `seed` branch, the parent of every dev and preview branch: fake people and fixture data only, never a real person's. Imported by the CLI with Node's type stripping: relative `.ts` imports only.
import type { db as appDb } from "../src/lib/db.ts";

/** The app's fixture rows go here: name the parameter `db` and insert each table's (`await db.insert(widgets).values([…]).onConflictDoNothing()`). */
export default async function seed(_db: typeof appDb): Promise<void> {}
```

6. Run `pnpm exec stack sync`. It adds `@wwchen/stack-db`'s blocks and `.claude/rules/stack-database.md` and regenerates `src/stack/env.ts`, `src/stack/health.ts` and `src/stack/next.ts` with the database's env fragment, health check and tracing; an app whose `src/lib/env.ts` passes `fragments` to `defineEnv` and whose `vitest.config.ts` passes them to `stackVitestConfig` needs nothing else for its variables and test isolation. Then run `pnpm exec stack check`, and set up Neon as `docs/runbook.md`, §2, describes.
