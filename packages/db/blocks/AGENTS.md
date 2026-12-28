<!-- Owned by @wwchen/stack-db: `stack sync` rewrites everything between these markers. Put your own text outside them. -->

## Database commands

| Task | Command |
|---|---|
| Your own Neon dev branch | `stack dev-setup` once; `stack with-neon <command>` runs a command against it |
| Dev server with no Neon | `stack dev --pglite` (PGlite in `.local-db/`, migrated and seeded) |
| Run an app script | `stack run <script> [args]` (your dev branch and `.env`, like `with-neon`) |
| Migrate | `pnpm db:migrate` (your dev branch) |
| Rebuild the `seed` branch (fake data; every dev and preview branch is cut from it) | `pnpm exec stack neon seed` |

## Database

- Postgres on Neon, with Drizzle. Local dev runs on your own Neon branch cut from `seed`, never from production; previews get their own branch, also from `seed`. Other people's data stays out of dev and previews.
- Local tooling refuses the production database unless you opt in deliberately.
- Tests run on PGlite (one connection only) and, in CI, a real Postgres.
- Schema changes go through `pnpm db:generate <name>` and a reviewed migration, never through the Neon console or a database MCP server.
- Never edit a generated migration by hand. Migrations run in the build or as an explicit command, never on app boot, and every migration is expand-then-contract.
- Code the CLI imports as plain Node (`src/db/**`, `db/seed.ts`) uses relative imports with `.ts`, never the `@/` alias.
- No Neon project id in the repo: it is in `.neon`, which Git ignores, or in `NEON_PROJECT_ID`; code and docs name those, never a value.
