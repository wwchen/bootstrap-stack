# @wwchen/stack-db

The database for an app on [`@wwchen/stack`](../stack): Postgres on Neon through Drizzle, its variables, test databases, and the `stack` commands that work on Neon branches and migrations.

Peers: [`@wwchen/stack`](../stack), at this package's version, and `drizzle-orm` and `drizzle-kit` at exact pins. `@electric-sql/pglite` and `@electric-sql/pglite-socket` are optional peers, for tests and `stack dev --pglite`.

Listing `@wwchen/stack-db` in the app's `package.json` composes it: `@wwchen/stack-db/stack`'s default export is its factory, and it takes no settings.

## Entry points

| Import | What it gives you |
|---|---|
| `@wwchen/stack-db` | `createDb` (the pooled client), `migrationStatus`, `databaseCheck(env)`, the dev-database guard that refuses production (`assertDevDatabase`), `explicitSslMode` |
| `@wwchen/stack-db/env` | `dbEnv`: `DATABASE_URL` (required in production, a placeholder during a build), `DATABASE_URL_UNPOOLED`, `PRODUCTION_DATABASE_HOST` |
| `@wwchen/stack-db/health` | `databaseCheck(env, { migrationsFolder })`: the database's `HealthCheck` for `healthRoute`, on its own one-connection pool opened at the first probe (`db` up or down, `migrations` applied, pending or unknown) |
| `@wwchen/stack-db/branches` | `databaseEnv(ctx, { preview })`, for a package's `stack` command that reaches the app's database: your Neon dev branch's connection variables (nothing when `DATABASE_URL` or `ENV_FILE` already names one), or with `preview` the shared `preview` branch's; never part of the app's runtime |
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

It gives [`@wwchen/stack-infra`](../infra)'s commands their share: the `migrate` build step, which `stack vercel-build` runs before `next build` (a Preview or Production deployment migrates its own database, and a preview whose database URL is production's is refused; anything else does nothing), and `stack doctor`'s checks of the Neon integration and the database variables. The core checks its own secrets (`CRON_SECRET`, `TOKEN_ENCRYPTION_KEY`).

`NEON_PROJECT_ID` comes from the environment; nothing in the package names a project or domain.
