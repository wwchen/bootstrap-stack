# @wwchen/stack

Shared building blocks for Next.js 16 apps on Neon, Better Auth, Resend and lew-ds. Apps are
normally created from the Copier template in
[wwchen/bootstrap-stack](https://github.com/wwchen/bootstrap-stack), which wires everything below;
this README is the package's reference.

Requires Node 24. The peer dependencies are exact pins: `next`, `react`, `react-dom`,
`drizzle-orm`, `@lew-ds/lds`, `@lew-ds/lds-react`, `@lew-ds/open-icons`. `@electric-sql/pglite` and
`@electric-sql/pglite-socket` are optional peers for tests and local development.

## Entry points

| Import | What it gives you |
|---|---|
| `@wwchen/stack/env` | `stackEnvSchema` and `stackEnv()`: the shared variables, validated; production requires `APP_URL`, `DATABASE_URL`, `BETTER_AUTH_SECRET`, `RESEND_API_KEY`, `EMAIL_FROM`. `SKIP_ENV_VALIDATION=1` skips it in builds (never at production runtime). |
| `@wwchen/stack/db` | the pooled client, `migrationStatus`, the dev-database guard that refuses production |
| `@wwchen/stack/db/testing`, `/db/testing/isolate` | test databases: PGlite by default, a real Postgres when `TEST_DATABASE_URL` is set |
| `@wwchen/stack/mail` | Resend through one `fetch`; development writes links to a sink file |
| `@wwchen/stack/auth` | `createAuth`: sessions, sign-in and sign-out, the hourly sign-in limit, safe redirect targets |
| `@wwchen/stack/auth/better-auth` | the Better Auth provider (magic link, optional Google for existing users, opt-in `emailAndPassword` reached in-process through `provider.instance`) |
| `@wwchen/stack/auth/proxy` | the `proxy.ts` helpers and `proxyMatcher` |
| `@wwchen/stack/next` | `withStack(appConfig)` for `next.config.ts`, `apiHandler` and `readJson`, `cronRoute` and `healthRoute` |
| `@wwchen/stack/ui`, `/ui/icons`, `/ui/globals.css`, `/ui/app.css` | lew-ds wiring, theme cookie, icon sprite and its usage check, and the CSS partials |
| `@wwchen/stack/configs/tsconfig.next.json`, `/configs/biome.json`, `/configs/vitest` | shared tool configs, consumed with `extends` or an import |
| `@wwchen/stack/testing/next` | tests only: `inServerAction` runs a function in a real Next server-action scope, `thrownBy` reads a `redirect()`/`notFound()` |

Sign-in never creates users: every user is added first (`stack user:create`), has an email, and the
email is unique, trimmed and lower-cased.

## The `stack` command

| Command | Does |
|---|---|
| `stack dev-setup` | creates your Neon dev branch from `seed` and migrates it |
| `stack with-neon <cmd>` | runs `<cmd>` against your dev branch; refuses production, `seed` and `preview` |
| `stack neon seed` | rebuilds the `seed` branch (fake data) and runs the app's `db/seed.ts` |
| `stack neon reset-preview` | re-cuts the shared `preview` branch from `seed` |
| `stack vercel-build` | Vercel's build command: migrate the deployment's database, then `next build` |
| `stack user:create <email> [--admin]` | adds a user through the app's `src/lib/auth.ts` |
| `stack sync-blocks [--check]` | refreshes the stack blocks in `AGENTS.md`, `CLAUDE.md`, `.gitignore`, `.env.example` |

`NEON_PROJECT_ID` comes from the environment; nothing in the package names a project or domain.

## Versioning

The package, the Copier template and the shared CI workflow share one version, tagged `vX.Y.Z`.
Releases are published to npm with provenance.
