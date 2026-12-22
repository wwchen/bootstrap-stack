---
description: Schema, migration and query conventions for the data layer (owned by @wwchen/stack-db)
paths:
  - "src/db/**"
  - "src/lib/db.ts"
  - "db/**"
  - "drizzle/**"
  - "drizzle.config.ts"
---

<!-- Owned by @wwchen/stack-db: `stack sync` writes this file. Put this app's own data rules in another file under .claude/rules/. -->

# Data layer conventions (stack)

- Postgres on Neon through Drizzle and `pg`, on the pooled `DATABASE_URL`; migrations use `DATABASE_URL_UNPOOLED` (the direct endpoint) when it is set. The one pool is `src/lib/db.ts`.
- Sign-in's tables (`app_user`, `session`, `account`, `verification`, `assume_event`, and `sign_up_limit` where `src/lib/auth.ts` opens sign-up) come from `@wwchen/stack-auth`: `src/db/schema.ts` re-exports the ones the app has from `authTables()`, so drizzle-kit generates them into this app's one migration history. Never add a column to them. App tables reference `appUser.id` (a uuid).
- A stack release that changes these tables brings its migration through the upgrade: `stack db:upgrade` generates it into `drizzle/` (`stack_<version>`), and CI's `stack check` fails while the schema has a change `drizzle/` has no migration for.
- Every user has an email: required, unique, lower-cased and trimmed. Users are added by an admin (`stack user:create`, `auth.users.add`); sign-in creates one only where `src/lib/auth.ts` opens sign-up. On the shared `preview` branch, add only your own email (`stack user:create <email> --preview`); `stack neon reset-preview` drops it.
- Every user-owned table carries `user_id` **and an index on it**. Query another user's row and the answer is 404, never 403.
- Schema changes: edit `src/db/schema.ts`, run `pnpm db:generate <name>` (snake_case, what it does: `add_widgets`; `stack_` is the upgrade's), review the SQL, commit it. Never edit a generated migration by hand, and never edit one that has run: add a new one.
- Never name a generated migration file in code, docs or a test; verify a migration by its effect.
- Migrations run in the Vercel build (`stack vercel-build`) or as an explicit command, never on app boot. Every migration is expand-then-contract: the old deployment keeps serving while the build migrates.
- Dev and preview branches are cut from `seed`, never from production. `db/seed.ts` holds fake people and fixture data only.
- Local tooling refuses the production database (`assertDevDatabase`) unless a command opts in deliberately (`ENV_FILE=…`, `ALLOW_REMOTE_DATABASE=1`). It also refuses a `DATABASE_URL` it cannot judge: one whose query names the host (`?host=`), one with no host (pg then reads `PGHOST`), or one whose host does not decode. Put the host in the URL itself.
- Tests start their own database (`startTestDatabase`: PGlite, or a throwaway database on `TEST_DATABASE_URL`). PGlite serves one connection: never open a second pool on its URL.
- `src/lib/**`, `src/db/**` and `db/seed.ts` are also imported by the `stack` CLI as plain Node (type stripping): relative imports that carry `.ts`, never `@/`.
- Money, if any, is integer minor units with a `_cents` suffix.
