# @wwchen/stack

Shared building blocks for Next.js 16 apps on Neon and lew-ds, and the `stack` command that runs the packages an app composes. Sign-in is [`@wwchen/stack-auth`](../auth), mail is [`@wwchen/stack-notify`](../notify) and hosting on Vercel is [`@wwchen/stack-infra`](../infra), released with this package under the same version, as is [`@wwchen/stack-upgrade`](../upgrade), which moves an app onto a release. Apps are normally created from the Copier template in [wwchen/bootstrap-stack](https://github.com/wwchen/bootstrap-stack), which wires everything below; this README is the package's reference.

Requires Node 24. The peer dependencies are exact pins: `next`, `react`, `react-dom`, `drizzle-orm`, `@lew-ds/lds`, `@lew-ds/lds-react`, `@lew-ds/open-icons`; `typescript` takes patch releases (`~`). `@electric-sql/pglite` and `@electric-sql/pglite-socket` are optional peers for tests and local development, and `storybook` and `@storybook/nextjs-vite` for an app's Storybook.

## Entry points

| Import | What it gives you |
|---|---|
| `@wwchen/stack` | `defineStack({ packages })` for the app's `stack.config.ts`, and the types a package implements for it (`StackPackage`, `Command`, `BuildStep`, `DoctorCheck`, `EnvFragment`, `Gate`, `HealthCheck`, …) |
| `@wwchen/stack/env` | `defineEnv({ fragments, schema })`: the app's variables, validated, from each package's env fragment plus the app's own `schema` (a name defined twice is an error naming both); `coreEnv`, the shared variables (production requires `APP_URL`, derived on Vercel when unset). `SKIP_ENV_VALIDATION=1` skips it in builds (never at production runtime). |
| `@wwchen/stack/db/env` | `dbEnv`: `DATABASE_URL` (required in production, a placeholder during a build), `DATABASE_URL_UNPOOLED`, `PRODUCTION_DATABASE_HOST` |
| `@wwchen/stack/db/branches` | `databaseEnv(ctx, { preview })`, for a package's `stack` command that reaches the app's database: your Neon dev branch's connection variables (nothing when `DATABASE_URL` or `ENV_FILE` already names one), or with `preview` the shared `preview` branch's; never part of the app's runtime |
| `@wwchen/stack/db` | the pooled client, `migrationStatus`, `databaseCheck(db)` (the database's `HealthCheck` for `healthRoute`), the dev-database guard that refuses production |
| `@wwchen/stack/db/testing`, `/db/testing/isolate` | test databases: PGlite by default, a real Postgres when `TEST_DATABASE_URL` is set |
| `@wwchen/stack/next` | `withStack(appConfig)` for `next.config.ts`, `apiHandler({ label, gate }, fn)` (the `Gate` decides the caller: its 401 answers `unauthenticated`, its 404 `not_found`, its principal reaches `fn`) and `readJson`, `cronRoute` (answers 500 when the job returns `alerting: true`) and `healthRoute({ token, checks })` (each `HealthCheck`'s fields join the answer for the token) |
| `@wwchen/stack/http` | `safeNext(raw, fallback?)` (a `?next=` kept only when it is a path on this site) and `clientIp(headers, hops)` (the caller, read from `X-Forwarded-For` counted from the right) |
| `@wwchen/stack/vercel` | the linked Vercel project's metadata through the Vercel CLI, for a package's `stack` command: `linkedProject` (`.vercel/project.json`), `vercelApi`, `listEnvs` and `envVarMeta` (each variable's metadata, never its value), `readJsonFile`; never part of the app's runtime |
| `@wwchen/stack/connections` | connected accounts (not sign-in): `connectionTable`, `createConnections` (start and callback route handlers, `token`, `list`, `connected`, `disconnect`), the `ConnectionProvider` type each app implements for its own services, AES-256-GCM token encryption under `TOKEN_ENCRYPTION_KEY` |
| `@wwchen/stack/connections/env` | `connectionsEnv`: `TOKEN_ENCRYPTION_KEY` |
| `@wwchen/stack/jobs` | multi-person scheduled jobs: `failingSince` and `isNewFailure` (alert on a failure's first 24 hours only), `mapLimit` |
| `@wwchen/stack/ui`, `/ui/icons`, `/ui/globals.css`, `/ui/app.css` | lew-ds wiring, theme cookie, icon sprite and its usage check, and the CSS partials |
| `@wwchen/stack/storybook` | an app's Storybook set up as its root layout sets up a page: `stackPreview({ icons, fontVariable, bodyClassName })` (the `<html>` theme classes with a light/dark toolbar, the icon sprite, a logging stand-in for the App Router's `useRouter()`, the viewports), and `PHONE` and `SMALL_PHONE` story globals |
| `@wwchen/stack/configs/tsconfig.next.json`, `/configs/biome.json`, `/configs/vitest` | shared tool configs, consumed with `extends` or an import |
| `@wwchen/stack/testing/next` | tests only: `inServerAction` runs a function in a real Next server-action scope, `thrownBy` reads a `redirect()`/`notFound()` |

Sign-in and mail are [`@wwchen/stack-auth`](../auth) and [`@wwchen/stack-notify`](../notify); the old paths (`@wwchen/stack/auth`, `/auth/better-auth`, `/auth/proxy`, `/mail`) are gone, and [`@wwchen/stack-upgrade`](../upgrade) moves an app's imports off them. Sign-in never creates users: every user is added first (`stack user:create`, a command of `@wwchen/stack-auth`), has an email, and the email is unique, trimmed and lower-cased.

### Connected accounts

An app that works on someone's behalf at another service (reading their data there through its OAuth API) has the person connect that account after signing in. A connection never signs anyone in and never creates a user. Wiring, with `TOKEN_ENCRYPTION_KEY` set (`openssl rand -base64 32`, and kept forever: a new key makes every stored token unreadable):

```ts
// src/db/schema.ts
export const connection = connectionTable(appUser);

// src/lib/connections.ts
export const connections = createConnections({
  db, table: connection, providers: [myService({ clientId, clientSecret })], // the app's own ConnectionProvider
  secret: env.BETTER_AUTH_SECRET, encryptionKey: env.TOKEN_ENCRYPTION_KEY, baseURL: env.APP_URL,
});

// app/api/connections/[provider]/start/route.ts — signed-in only
//   return connections.start(session.user.id, provider, url.searchParams.get("next") ?? "/");
// app/api/connections/[provider]/callback/route.ts
//   return connections.callback(request, session?.user.id ?? null);
```

The callback lands on `next` with `?connection=<provider>&result=<code>`, where the code is one of `connected`, `invalid`, `expired`, `wrong_user`, `denied`, `exchange` or `taken`. It accepts a code only when the signed state holds, has not expired (10 minutes), this browser started the flow (a one-off HttpOnly cookie) and the same person is still signed in. Register `<APP_URL>/api/connections/<provider>/callback` as the provider's redirect URL. One account at a provider can be connected to one person here; removing a person removes their connections.

## The `stack` command

| Command | Does |
|---|---|
| `stack dev-setup` | creates your Neon dev branch from `seed` and migrates it |
| `stack with-neon <cmd>` | runs `<cmd>` against your dev branch; refuses production, `seed` and `preview` |
| `stack dev [--pglite]` | `next dev` on your dev branch; `--pglite`: on PGlite in `.local-db/` (migrated, seeded once), no Neon |
| `stack run <script> [args]` | runs an app script with Node (type stripping) and the app's database and `.env`; `ENV_FILE` opts in to another |
| `stack neon seed` | rebuilds the `seed` branch (fake data) and runs the app's `db/seed.ts` |
| `stack neon reset-preview [--set-vercel]` | re-cuts the shared `preview` branch from `seed`; `--set-vercel` writes its URLs as Vercel's sensitive Preview `DATABASE_URL`/`DATABASE_URL_UNPOOLED` |
| `stack db:check` | fails when the app's `src/db/schema.ts` has changes `drizzle/` has no migration for; app CI runs it |
| `stack db:generate <name> [drizzle-kit flags]` | the app's `pnpm db:generate`: drizzle-kit generate under a snake_case name that says what the migration does (`stack_` names are the upgrade's) |
| `stack db:upgrade` | generates the migration for the stack's tables' changes into `drizzle/` as `stack_<version>`; Copier's task runs it after the upgrade |
| `stack sync-blocks [--check]` | writes each composed package's marked block (`stack` first, then `stack.config.ts`'s order) in `AGENTS.md`, `CLAUDE.md`, `.gitignore`, `.env.example`, and removes the block of a package the app no longer composes, saying each one it removes; `--check` exits 1 when any block is missing, stale or orphaned |

Each package the app's `stack.config.ts` composes adds its own commands: `@wwchen/stack-auth` gives `stack user:create` and `stack user:role`, and `@wwchen/stack-infra` gives `stack vercel-build` and `stack doctor` (their READMEs). When two composed packages give one command, `stack` runs nothing and names both; so too for an entry of `packages` that is not a package, such as a factory listed without its call (`infra` for `infra()`), which `defineStack` also makes a type error.

`stack` also says on stderr what the app does not compose, without changing what runs, its exit code or its stdout. With no `stack.config.ts`, every command first prints one line: ``stack.config.ts is missing: the app composes no packages, so only the stack's built-in commands run and `stack sync-blocks` writes only the stack's own blocks.`` With one, it prints a line for each dependency in the app's `package.json` (`dependencies` and `devDependencies`) whose installed package has a `./stack` entry that `stack.config.ts` does not compose: ``<name> is installed but stack.config.ts does not compose it: add its `/stack` entry to `packages`, or remove the dependency.``

This package gives those two its share: the `migrate` build step, which `stack vercel-build` runs before `next build` (a Preview or Production deployment migrates its own database, and a preview whose database URL is production's is refused; anything else does nothing), and `stack doctor`'s checks of the Neon integration, the database variables and the shared `CRON_SECRET` and `TOKEN_ENCRYPTION_KEY`.

`NEON_PROJECT_ID` comes from the environment; nothing in the package names a project or domain.

## Versioning

The package, `@wwchen/stack-auth`, `@wwchen/stack-notify`, `@wwchen/stack-infra`, `@wwchen/stack-upgrade`, the Copier template and the shared CI workflow share one version, tagged `vX.Y.Z`. Releases are published to npm with provenance.
