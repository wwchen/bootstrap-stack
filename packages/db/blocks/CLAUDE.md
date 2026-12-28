<!-- Owned by @wwchen/stack-db: `stack sync` rewrites everything between these markers. Put your own text outside them. -->

## Database

Postgres on Neon (PGlite in tests) · Drizzle ORM.

| Task | Command |
|---|---|
| Local database | Your own Neon dev branch: `stack dev-setup` once, then `stack with-neon <command>` |
| No Neon at hand | `stack dev --pglite`: PGlite in `.local-db/`, migrated and seeded, then `next dev` |
| Run an app script | `stack run <script> [args]` (your dev branch and `.env`, like `with-neon`) |
| DB generate / apply migration | `pnpm db:generate <name>` (snake_case, what it does: `add_widgets`) · `pnpm db:migrate` |
| Seed the shared `seed` branch | `stack neon seed` (runs the app's `db/seed.ts`) |
| Reset the shared preview branch | `stack neon reset-preview` (`--set-vercel` also writes its URLs into Vercel's Preview variables) |

**Local dev runs on a Neon dev branch** (`dev/<os-user>`), cut from `seed`, which holds fake data. `stack with-neon` reads the branch's connection strings on every run and refuses the production database. Check the `[neon] <branch>` line it prints before running a database command.

**One connection on PGlite.** The tests run on PGlite: a single backend. A script run while another process holds that connection is refused; stop the other process first.

### Database code rules

`src/db/**` and `db/seed.ts` follow the code rule on imports: relative imports carry `.ts` and the `@/` alias is forbidden, because those files also run as plain Node.

### Database rules

- Drizzle schema and migrations: generate with `pnpm db:generate <name>`, review the SQL, never edit a generated migration by hand. Every migration is expand-then-contract, because the old deployment serves while the build migrates.
- Migrations run in the Vercel build (`stack vercel-build`) or as an explicit command, never on app boot. A preview build migrates its own Neon branch and refuses production's endpoint; a production build migrates production's database before building.
- The app uses `pg` on the pooled `DATABASE_URL`; migrations use `DATABASE_URL_UNPOOLED` when set.
- Dev and preview branches come from `seed`, never from production, so other people's data stays out of dev and previews.
- Money, if any, is stored as integer minor units, never floats.

### Database security rules

1. Local tooling refuses the production database unless explicitly opted in.
2. Other people's data stays out of dev and previews.
3. No Neon project id in the repo: it is in `.neon`, which Git ignores, or in `NEON_PROJECT_ID`; code and docs name those, never a value.

### Database non-negotiable

Never edit a generated migration by hand.
