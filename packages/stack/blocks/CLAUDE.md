<!-- Owned by @wwchen/stack: `stack sync` rewrites everything between these markers. Put your own text outside them. -->

## Commands

| Task | Command |
|---|---|
| Install | `pnpm install --frozen-lockfile` |
| Dev server | `pnpm dev` (http://localhost:3000) |
| Typecheck | `pnpm typecheck` |
| Lint / format | `pnpm lint` · `pnpm lint:fix` |
| Tests | `pnpm test` · one file: `pnpm test tests/unit/<name>.test.ts` |
| Refresh what the stack writes: its blocks in this file, the files it owns and its generated modules (recorded in `stack.files.json`) | `stack sync` |
| Check the app against the stack: `stack sync --check`, then every package's checks (what CI runs) | `stack check` |

**Gate:** `pnpm typecheck && pnpm lint && pnpm test` must pass before any task is marked done. Never mark a task done with a failing gate command.

Node is pinned in `.nvmrc`; pnpm is installed with `npm install -g pnpm@<version from packageManager>`, not through Corepack. Dependency versions live in `pnpm-lock.yaml`: read it, never guess one.

## Stack

Next.js (App Router) · TypeScript · Vercel · `@wwchen/stack` for the shared code, configs and CLI.

## Code rules

1. Relative imports carry `.ts`. The `@/` alias is allowed only in `src/app/**`, `src/components/**` and `tests/**`; in `src/lib/**` and `scripts/**` it is forbidden, because those files also run as plain Node.
2. Server components by default. `"use client"` only for state, effects or event handlers, on the smallest leaf. Never on a layout.
3. Validate at the edge: every route handler reads its body with `readJson(req, schema)` (a zod schema) before any logic. It answers a failed parse with 422 `invalid_input` and a `details` array, and a body that is not JSON with 400 `invalid_json`. A parse error anywhere else is a bug: `apiHandler` logs it and answers 500.
4. Authorization is server-side on every request. A hidden button is not a permission. Another user's row answers 404, never 403.
5. 300 lines is the component ceiling. Past that, split by responsibility.
6. No new dependency without a reason in the commit message. Check the standard library first.
7. Never write a CDN- or vendor-specific client-IP header name in app code; the client IP comes from the stack's one helper.
8. Never write a `"use server"` module in shared code; the app's own `actions.ts` marks wrappers.
9. Code, comments, docs and tests describe what is, never what was: no "no longer", "used to", "left over from", "moved from", retired names or the story of a change. History lives in git, commit messages and PRs. A rule's reason is stated as a reason, not as an anecdote. Everything under `docs/superpowers/` is archival: written once, never kept up to date.

## Security rules

1. `CRON_SECRET` can only trigger scheduled jobs (counts-only responses); admin and data access never accept it.
2. No free text from URLs is ever rendered; redirects carry short codes.
3. Mutations require JSON and same-origin.
4. Previews get their own secrets and no production third-party keys.
5. Never commit secrets, `.env` or build output. No deployment's domain or key in the repo: code, docs and this file name variables (`APP_URL`), never a value. `.env.example` is committed and stays in sync; `.env` never is.
6. An origin other than the app's own that a page loads from (an image, a script, a frame, a `fetch`) goes in `coreSettings({ allowedOrigins })` in `stack.config.ts`, by kind; then run `stack sync`. No code sets `Content-Security-Policy`: the stack sends it, on a production build and on a preview but not under `pnpm dev`, so a page that works there and not on a preview is usually missing an origin. Any script from a `scripts` origin runs in the app with the signed-in person's rights: list one only where every script it serves is trusted, never a public package CDN.

## Non-negotiable

1. Never commit secrets or `.env`.
2. Never mark a task done with a failing gate command.
3. Never merge a pull request into `main` for the owner. Open the PR, get its checks green, and stop; the owner merges.
