<!-- Owned by @wwchen/stack-infra: `stack sync-blocks` rewrites everything between these markers. Put your own text outside them. -->

## Hosting

Vercel, through `@wwchen/stack-infra`.

| Task | Command |
|---|---|
| Build | `pnpm build` · on Vercel: `stack vercel-build` (migrates the deployment's own database first) |
| Check the Vercel project's setup | `stack doctor` (read-only; exits 1 on an error) |
