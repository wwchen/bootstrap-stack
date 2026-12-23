<!-- Owned by @wwchen/stack: `stack sync` rewrites everything between these markers. Put your own text outside them. -->

## Commands (stack apps)

| Task | Command |
|---|---|
| Install | `pnpm install --frozen-lockfile` |
| Dev server | `pnpm dev` (http://localhost:3000) |
| Build | `pnpm build` |
| Typecheck | `pnpm typecheck` |
| Lint / format | `pnpm lint` · `pnpm lint:fix` |
| Tests | `pnpm test` · one file: `pnpm test tests/unit/<name>.test.ts` |
| Refresh what the stack writes: its blocks in this file, the files it owns and its generated modules (recorded in `stack.files.json`) | `stack sync` |
| Check the app against the stack: `stack sync --check`, then every package's checks (what CI runs) | `stack check` |

**Gate:** `pnpm typecheck && pnpm lint && pnpm test` must pass before any task is marked done.

## Stack rules

1. Never commit secrets or `.env`. `.env.example` lists names only, with empty values.
2. Relative imports carry `.ts`. The `@/` alias is only for `src/app/**`, `src/components/**` and `tests/**`; code the CLI imports as plain Node (`src/lib/**`) uses relative imports.
3. Server components by default. `"use client"` only for state, effects or event handlers, on the smallest leaf, never on a layout.
4. Validate at the edge: parse every route handler's input with zod before any logic.
5. Authorization is server-side on every request. Another user's row answers 404, never 403.

## Next.js notes

The request hook is `src/proxy.ts`, not `middleware.ts`. Next's own agent rules block (written by `next dev`) lives outside this block; leave it alone.

## Security

1. `CRON_SECRET` can only trigger scheduled jobs; admin and data access never accept it.
2. Never render free text from a URL; redirects carry short codes.
3. Mutations require JSON and a same-origin request.
4. Previews get their own secrets and no production third-party keys.
5. Never write a deployment's domain in the repo. Name variables (`APP_URL`), never a host.
6. An origin other than the app's own that a page loads from (an image, a script, a frame, a `fetch`) goes in `coreSettings({ allowedOrigins })` in `stack.config.ts`, by kind; then run `stack sync`. No code sets `Content-Security-Policy`: the stack sends it, on a production build and on a preview but not under `pnpm dev`, so a page that works there and not on a preview is usually missing an origin. Any script from a `scripts` origin runs in the app with the signed-in person's rights: list one only where every script it serves is trusted, never a public package CDN.
