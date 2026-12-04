# Basic

<!-- What this app is and its own rules go here, outside the stack's blocks. -->

`vercel.json` is this app's file: add a cron per scheduled job there. Keep its `installCommand` and `buildCommand` (`pnpm exec stack vercel-build`, which migrates the deployment's database before `next build`) as the template wrote them.

<!-- BEGIN:stack -->
<!-- END:stack -->

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
