<!-- Owned by @wwchen/stack-infra: `stack sync` rewrites everything between these markers. Put your own text outside them. -->

## Hosting

Vercel, through `@wwchen/stack-infra`.

| Task | Command |
|---|---|
| Build | `pnpm build` · on Vercel: `stack vercel-build` (migrates the deployment's own database first) |
| Put the app live, or see what it still lacks | `stack launch` (at the owner's terminal: asks before it makes anything; exits 1 while a step is left) |
| Check the Vercel project's setup | `stack doctor` (read-only; exits 1 on an error) |
