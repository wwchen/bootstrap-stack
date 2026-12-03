# Basic

<!-- What this app is and its own rules go here, outside the stack block. AGENTS.md has the same
     stack rules for other agents. -->

<!-- BEGIN:stack -->
<!-- Owned by @wwchen/stack: `stack sync-blocks` rewrites everything between these markers. Put your own text outside them. -->

## Commands

| Task | Command |
|---|---|
| Install | `pnpm install --frozen-lockfile` |
| Dev server | `pnpm dev` (http://localhost:3000) |
| Local database | Your own Neon dev branch: `stack dev-setup` once, then `stack with-neon <command>` |
| No Neon at hand | `stack dev --pglite`: PGlite in `.local-db/`, migrated and seeded, then `next dev` |
| Run an app script | `stack run <script> [args]` (your dev branch and `.env`, like `with-neon`) |
| Build | `pnpm build` · on Vercel: `stack vercel-build` (migrates the deployment's own database first) |
| Typecheck | `pnpm typecheck` |
| Lint / format | `pnpm lint` · `pnpm lint:fix` |
| Tests | `pnpm test` · one file: `pnpm test tests/unit/<name>.test.ts` |
| Storybook | `pnpm storybook` (http://localhost:6006) · every story built, as CI does: `pnpm storybook:build` |
| DB generate / apply migration | `pnpm db:generate <name>` (snake_case, what it does: `add_widgets`) · `pnpm db:migrate` |
| Seed the shared `seed` branch | `stack neon seed` (runs the app's `db/seed.ts`) |
| Reset the shared preview branch | `stack neon reset-preview` (`--set-vercel` also writes its URLs into Vercel's Preview variables) |
| Check the Vercel project's setup | `stack doctor` (read-only; exits 1 on an error) |
| Add a user / an admin | `stack user:create <email> [--admin]` (on your dev branch; production: the runbook's "First admin") |
| Sign in on a preview | `stack user:create <your email> --admin --preview` (your own email only; `stack neon reset-preview` drops it) |
| Change a user's role | `stack user:role <email> <admin\|user>` (keeps at least one admin) |
| Refresh the stack blocks in this file | `stack sync-blocks` (`--check` in CI) |

**Gate:** `pnpm typecheck && pnpm lint && pnpm test` must pass before any task is marked done. Never mark a task done with a failing gate command.

Node is pinned in `.nvmrc`; pnpm is installed with `npm install -g pnpm@<version from packageManager>`, not through Corepack. Dependency versions live in `pnpm-lock.yaml`: read it, never guess one.

## Stack

Next.js (App Router) · TypeScript · Tailwind CSS v4 (layout only) · LDS, product theme (`@lew-ds/lds`) · Postgres on Neon (PGlite in tests) · Drizzle ORM · Better Auth, self-hosted (email magic link through Resend, optional Google for added users) · Vercel · `@wwchen/stack` for the shared code, configs and CLI.

**Local dev runs on a Neon dev branch** (`dev/<os-user>`), cut from `seed`, which holds fake users and fixture data. `stack with-neon` reads the branch's connection strings on every run and refuses the production database. Check the `[neon] <branch>` line it prints before running a database command.

**One connection on PGlite.** The tests run on PGlite: a single backend. A script run while another process holds that connection is refused; stop the other process first.

## Code rules

1. Relative imports carry `.ts`. The `@/` alias is allowed only in `src/app/**`, `src/components/**` and `tests/**`; in `src/lib/**`, `src/db/**`, `db/seed.ts` and `scripts/**` it is forbidden, because those files also run as plain Node.
2. Server components by default. `"use client"` only for state, effects or event handlers, on the smallest leaf. Never on a layout.
3. Validate at the edge: every route handler reads its body with `readJson(req, schema)` (a zod schema) before any logic. It answers a failed parse with 422 `invalid_input` and a `details` array, and a body that is not JSON with 400 `invalid_json`. A parse error anywhere else is a bug: `apiHandler` logs it and answers 500.
4. Authorization is server-side on every request. A hidden button is not a permission. Another user's row answers 404, never 403.
5. 300 lines is the component ceiling. Past that, split by responsibility.
6. No new dependency without a reason in the commit message. Check the standard library first.
7. Never write a CDN- or vendor-specific client-IP header name in app code; the client IP comes from the stack's one helper.
8. Never write a `"use server"` module in shared code; the app's own `actions.ts` marks wrappers.
9. Code, comments, docs and tests describe what is, never what was: no "no longer", "used to", "left over from", "moved from", retired names or the story of a change. History lives in git, commit messages and PRs. A rule's reason is stated as a reason, not as an anecdote. Dated plans and specs under `docs/superpowers/` are archival: written once, never kept up to date.

## Design system

The design system is LDS (Lew Design System), product theme: `@lew-ds/lds`, `@lew-ds/lds-react` and `@lew-ds/open-icons`, pinned exactly. LDS paints through its own class names; the app never restyles them, and the app's `app.css` is the only place it fills a gap.

- Components come from `@lew-ds/lds-react`, imported through `@wwchen/stack/ui`. An icon-only action is `IconButton`. `<IconSprite>` in the root layout inlines the glyphs the app names and what LDS's components draw, nothing else; `checkIcons` guards it in a test.
- **Never hand-roll a pill, button, input, table or banner.** If LDS lacks something, fix it upstream in LDS, never at a call site.
- **Tailwind is for layout only.** Its colour, type, radius and shadow utilities resolve to LDS roles through `@wwchen/stack/ui/globals.css`. No raw hex or px in a component.
- Layouts respond to the width a component has (container queries), never to the device.
- Theme is a cookie (`theme-product mode-*`) read and written through the stack's `/ui` helpers.
- A design change lands in the component and its stories (narrow and wide) in the same change, and carries to every component that shows the same thing.
- Stories live beside their component as `*.stories.tsx` and render the real components from fixture data; a story never hand-builds a look. `PHONE` (390px) and `SMALL_PHONE` (320px) from `@wwchen/stack/storybook` open a story narrow, and the toolbar switches light and dark.

## Database rules

- Drizzle schema and migrations: generate with `pnpm db:generate <name>`, review the SQL, never edit a generated migration by hand. Every migration is expand-then-contract, because the old deployment serves while the build migrates.
- Migrations run in the Vercel build (`stack vercel-build`) or as an explicit command, never on app boot. A preview build migrates its own Neon branch and refuses production's endpoint; a production build migrates production's database before building.
- The app uses `pg` on the pooled `DATABASE_URL`; migrations use `DATABASE_URL_UNPOOLED` when set.
- Dev and preview branches come from `seed`, never from production, so other people's data stays out of dev and previews. Previews get their own secrets and no production third-party keys.
- Money, if any, is stored as integer minor units, never floats.
- Every user has an email: required, unique, lower-cased and trimmed.

## Security rules

1. `CRON_SECRET` can only trigger scheduled jobs (counts-only responses); admin and data access never accept it.
2. No free text from URLs is ever rendered; redirects carry short codes.
3. Sign-in links are single-use and expire; OAuth `state` is signed and bound to the browser that started the flow.
4. Sessions: HttpOnly, Secure (when https), SameSite=Lax; mutations require JSON and same-origin.
5. Anti-enumeration on magic links; hashed tokens.
6. Local tooling refuses the production database unless explicitly opted in.
7. Connected-account tokens are encrypted at rest (AES-256-GCM); Better Auth never stores third-party API tokens.
8. Other people's data stays out of dev and previews.
9. Never commit secrets, `.env` or build output. No deployment's domain, Neon project id or key in the repo: code, docs and this file name variables (`APP_URL`, `EMAIL_FROM`, `NEON_PROJECT_ID`), never a value. `.env.example` is committed and stays in sync; `.env` never is.

## Non-negotiable

1. Never commit secrets or `.env`. Never edit a generated migration by hand.
2. Never mark a task done with a failing gate command.
3. Never merge a pull request into `main` for the owner. Open the PR, get its checks green, and stop; the owner merges.
<!-- END:stack -->
