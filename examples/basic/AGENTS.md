# Basic

<!-- What this app is and its own rules go here, outside the stack block. -->

`vercel.json` is this app's file: add a cron per scheduled job there. Keep its `installCommand` and `buildCommand` (`pnpm exec stack vercel-build`, which migrates the deployment's database before `next build`) as the template wrote them.

<!-- BEGIN:stack -->
<!-- Owned by @wwchen/stack: `stack sync-blocks` rewrites everything between these markers. Put your own text outside them. -->

## Commands (stack apps)

| Task | Command |
|---|---|
| Install | `pnpm install --frozen-lockfile` |
| Dev server | `pnpm dev` (http://localhost:3000) |
| Your own Neon dev branch | `stack dev-setup` once; `stack with-neon <command>` runs a command against it |
| Dev server with no Neon | `stack dev --pglite` (PGlite in `.local-db/`, migrated and seeded) |
| Run an app script | `stack run <script> [args]` (your dev branch and `.env`, like `with-neon`) |
| Build | `pnpm build` |
| Typecheck | `pnpm typecheck` |
| Lint / format | `pnpm lint` · `pnpm lint:fix` |
| Tests | `pnpm test` · one file: `pnpm test tests/unit/<name>.test.ts` |
| Storybook | `pnpm storybook` (http://localhost:6006) · every story built, as CI does: `pnpm storybook:build` |
| Migrate | `pnpm db:migrate` (your dev branch) |
| Rebuild the `seed` branch (fake data; every dev and preview branch is cut from it) | `pnpm exec stack neon seed` |
| Add a user | `stack user:create <email> [--admin]` (on your dev branch; production: the runbook's "First admin") |
| Sign in on a preview | `stack user:create <your email> --admin --preview` (your own email only; `stack neon reset-preview` drops it) |
| Change a user's role | `stack user:role <email> <admin\|user>` |
| Check the Vercel project's setup | `stack doctor` (read-only; exits 1 on an error) |
| Refresh the stack blocks in this file | `stack sync-blocks` (`--check` in CI) |

**Gate:** `pnpm typecheck && pnpm lint && pnpm test` must pass before any task is marked done.

## Stack rules

1. Never commit secrets or `.env`. `.env.example` lists names only, with empty values.
2. Never edit a generated migration by hand. Migrations run in the build or as an explicit command, never on app boot, and every migration is expand-then-contract.
3. Relative imports carry `.ts`. The `@/` alias is only for `src/app/**`, `src/components/**` and `tests/**`; code the CLI imports as plain Node (`src/lib/**`, `src/db/**`, `db/seed.ts`) uses relative imports.
4. Server components by default. `"use client"` only for state, effects or event handlers, on the smallest leaf, never on a layout.
5. Validate at the edge: parse every route handler's input with zod before any logic.
6. Authorization is server-side on every request. Another user's row answers 404, never 403.
7. Everyone signs in by email; sign-in never creates a user.

## Next.js notes

The request hook is `src/proxy.ts`, not `middleware.ts`. Next's own agent rules block (written by `next dev`) lives outside this block; leave it alone.

## Design system

The design system is LDS (Lew Design System), product theme: `@lew-ds/lds`, `@lew-ds/lds-react` and `@lew-ds/open-icons`, pinned exactly in `package.json`.

- Components come from `@lew-ds/lds-react`, imported through `@wwchen/stack/ui`, which routes `Button`, `Link` and `Row` hrefs through `next/link`. An icon-only action is `IconButton`.
- Never hand-roll a pill, button, input, table or banner. If LDS lacks something, fix it upstream in LDS, never at a call site.
- LDS paints through its own class names; the app never restyles them. The app's own `app.css` is the only place it fills a gap.
- Tailwind is for layout only. Its colour, type, radius and shadow utilities resolve to LDS roles through the stack's `globals.css`. No raw hex or px in a component.
- A design change lands in the component and its stories (narrow and wide) in the same change, and carries to every component that shows the same thing.
- Stories live beside their component as `*.stories.tsx` and render the real components from fixture data; a story never hand-builds a look. `PHONE` (390px) and `SMALL_PHONE` (320px) from `@wwchen/stack/storybook` open a story narrow, and the toolbar switches light and dark.

## Database

- Postgres on Neon, with Drizzle. Local dev runs on your own Neon branch cut from `seed`, never from production; previews get their own branch, also from `seed`. Other people's data stays out of dev and previews.
- Local tooling refuses the production database unless you opt in deliberately.
- Tests run on PGlite (one connection only) and, in CI, a real Postgres.
- Every user has an email: required, unique, lower-cased and trimmed.
- Schema changes go through `pnpm db:generate` and a reviewed migration, never through the Neon console or a database MCP server.

## Security

1. `CRON_SECRET` can only trigger scheduled jobs; admin and data access never accept it.
2. Never render free text from a URL; redirects carry short codes.
3. Sign-in links are single-use and expire. OAuth `state` is signed and bound to the browser that started the flow.
4. Sessions are HttpOnly, Secure (when https), SameSite=Lax. Mutations require JSON and a same-origin request.
5. Magic links are anti-enumeration, with hashed tokens and sign-in rate limits.
6. Connected-account tokens are encrypted at rest; Better Auth never stores third-party API tokens.
7. Previews get their own secrets and no production third-party keys.
8. Never write a deployment's domain in the repo. Name variables (`APP_URL`, `EMAIL_FROM`), never a host.
<!-- END:stack -->

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
