# @wwchen/stack

Shared building blocks for Next.js 16 apps on lew-ds, and the `stack` command that runs the packages an app composes. The database is [`@wwchen/stack-db`](../db), sign-in is [`@wwchen/stack-auth`](../auth), mail is [`@wwchen/stack-notify`](../notify) and hosting on Vercel is [`@wwchen/stack-infra`](../infra), released with this package under the same version, as is [`@wwchen/stack-upgrade`](../upgrade), which moves an app onto a release. Apps are normally created from the Copier template in [wwchen/bootstrap-stack](https://github.com/wwchen/bootstrap-stack), which wires everything below; this README is the package's reference.

Requires Node 24. The peer dependencies are exact pins: `next`, `react`, `react-dom`, `@lew-ds/lds`, `@lew-ds/lds-react`, `@lew-ds/open-icons`; `typescript` takes patch releases (`~`). `drizzle-orm` is an optional peer, for connected accounts, and `storybook` and `@storybook/nextjs-vite` for an app's Storybook.

## Entry points

| Import | What it gives you |
|---|---|
| `@wwchen/stack` | `defineStack({ settings })` for the app's `stack.config.ts`, and the types a package implements for it (`StackPackage`, `Command`, `BuildStep`, `DoctorCheck`, `EnvFragment`, `Gate`, `HealthCheck`, …) |
| `@wwchen/stack/env` | `defineEnv({ fragments, schema })`: the app's variables, validated, from each package's env fragment plus the app's own `schema` (a name defined twice is an error naming both); `coreEnv`, the shared variables (production requires `APP_URL`, derived on Vercel when unset). `SKIP_ENV_VALIDATION=1` skips it in builds (never at production runtime). |
| `@wwchen/stack/next` | `withStack(appConfig, { tracing })` for `next.config.ts`, `apiHandler({ label, gate }, fn)` (the `Gate` decides the caller: its 401 answers `unauthenticated`, its 404 `not_found`, its principal reaches `fn`) and `readJson`, `cronRoute` (answers 500 when the job returns `alerting: true`) and `healthRoute({ token, checks })` (each `HealthCheck`'s fields join the answer for the token) |
| `@wwchen/stack/http` | `safeNext(raw, fallback?)` (a `?next=` kept only when it is a path on this site) and `clientIp(headers, hops)` (the caller, read from `X-Forwarded-For` counted from the right) |
| `@wwchen/stack/vercel` | the linked Vercel project's metadata through the Vercel CLI, for a package's `stack` command: `linkedProject` (`.vercel/project.json`), `vercelApi`, `listEnvs` and `envVarMeta` (each variable's metadata, never its value), `readJsonFile`; never part of the app's runtime |
| `@wwchen/stack/connections` | connected accounts (not sign-in): `connectionTable`, `createConnections` (start and callback route handlers, `token`, `list`, `connected`, `disconnect`), the `ConnectionProvider` type each app implements for its own services, AES-256-GCM token encryption under `TOKEN_ENCRYPTION_KEY` |
| `@wwchen/stack/connections/env` | `connectionsEnv`: `TOKEN_ENCRYPTION_KEY` |
| `@wwchen/stack/jobs` | multi-person scheduled jobs: `failingSince` and `isNewFailure` (alert on a failure's first 24 hours only), `mapLimit` |
| `@wwchen/stack/ui`, `/ui/icons`, `/ui/globals.css`, `/ui/app.css` | lew-ds wiring, theme cookie, icon sprite and its usage check, and the CSS partials |
| `@wwchen/stack/storybook` | an app's Storybook set up as its root layout sets up a page: `stackPreview({ icons, fontVariable, bodyClassName })` (the `<html>` theme classes with a light/dark toolbar, the icon sprite, a logging stand-in for the App Router's `useRouter()`, the viewports), and `PHONE` and `SMALL_PHONE` story globals |
| `@wwchen/stack/configs/tsconfig.next.json`, `/configs/biome.json`, `/configs/vitest` | shared tool configs, consumed with `extends` or an import; `/configs/vitest` is `stackVitestConfig(overrides, { fragments })`, whose `fragments` are required (an app passes the generated `src/stack/env.ts`'s, whatever packages it has, so each package's test values reach its tests; a package's own test config passes its own list or `[]`) |
| `@wwchen/stack/testing/next` | tests only: `inServerAction` runs a function in a real Next server-action scope, `thrownBy` reads a `redirect()`/`notFound()` |

Sign-in and mail are [`@wwchen/stack-auth`](../auth) and [`@wwchen/stack-notify`](../notify). Sign-in never creates users: every user is added first (`stack user:create`, a command of `@wwchen/stack-auth`), has an email, and the email is unique, trimmed and lower-cased.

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
| `stack check` | runs `stack sync --check`, then every composed package's checks in package order (each package's check of the files it reads from the app, below, and the database package's `db:check` among them), all of them even after a failure; names each failure as `<package>: <check>: <message>` and exits 1 if any failed; app CI runs it |
| `stack sync [--check]` | writes each composed package's marked block (`stack` first, then the packages in the order `package.json`'s dependencies need) in `AGENTS.md`, `CLAUDE.md`, `.gitignore`, `.env.example`; the files each package owns, recorded in `stack.files.json`; and the generated modules `src/stack/env.ts` (the `fragments` the app's `defineEnv` and `stackVitestConfig` take), `src/stack/health.ts` and `src/stack/next.ts`. It removes the block and the files of a package the app no longer composes, saying each one it removes; `--check` exits 1 when anything is missing, stale or orphaned. It refuses, changing nothing, an existing file at an owned path that `stack.files.json` does not record (move your code out of it or delete it), and a path two packages own. `stack sync-blocks` is the same command under a second name, which the copier-update workflow and the tests of apps made before 0.11 run; the bare `stack` lists it once, as `sync` |

The `stack` command finds the app's packages in `package.json`: each package in its `dependencies` or `devDependencies` whose `package.json` has `exports["./stack"]` is composed, and the core reads nothing else of a package but npm's fields.

Any dependency that exports `./stack` is composed, whoever publishes it, and is held to the suite's version: `stack` runs nothing until it is at the version `@wwchen/stack` is.

It runs only from the app's root: a folder with no `package.json` is refused, with nothing written. It refuses, one line per problem with its fix and exit 1, a stack peer the app does not list, a listed package that is not installed, two versions of the suite and a dependency cycle. Each stack package the app's `package.json` lists adds its own commands: `@wwchen/stack-db` gives the Neon branch and migration commands (`stack with-neon`, `stack dev`, `stack dev-setup`, `stack run`, `stack neon`, `stack db:check`, `stack db:generate`, `stack db:upgrade`), `@wwchen/stack-auth` gives `stack user:create` and `stack user:role`, and `@wwchen/stack-infra` gives `stack vercel-build` and `stack doctor` (their READMEs). When two composed packages give one command, `stack` runs nothing and names both; so too for a package whose `./stack` entry's default export is not a factory, or whose factory throws or returns something other than a package named as its `package.json`.

The core owns `next.config.ts` (the app's own settings are in `next.config.app.ts`), `src/app/api/health/route.ts` and `.claude/rules/stack-ui.md` in an app (the route imports the app's `src/lib/env.ts`, and `next.config.ts` its `next.config.app.ts`: "Files the app writes", below), and its blocks hold the rules every app follows. It has no database code, text or variable. The core gives `stack doctor` one check of its own: a warning when `CRON_SECRET` or `TOKEN_ENCRYPTION_KEY` is one variable for Production and Preview, so a preview never holds production's secret. Each composed package checks its own variables (`@wwchen/stack-db` the database's and the Neon integration's, `@wwchen/stack-auth` sign-in's secrets, `@wwchen/stack-notify` `RESEND_API_KEY`).

`stack.config.ts` is optional: it gives the listed packages their settings (`defineStack({ settings: [authSettings({ … })] })`), and `stack` refuses settings for a package `package.json` does not list. A package that needs settings and has none refuses to build, saying what to write.

## Files the app writes

The core's owned files import two files that are the app's own code, which `stack sync` never writes. `stack check` names either one that is missing (`@wwchen/stack: src/lib/env.ts: missing: …`), and the template writes both.

`src/lib/env.ts` exports `env`, the app's validated variables. The health route imports it as `@/lib/env`, reads `env.HEALTH_TOKEN` and hands `env` to each package's health check, so it is `defineEnv` over the generated `fragments` plus the app's own variables:

```ts
// The app's one validated config. Imported by the CLI with Node's type stripping, so imports here are relative and carry `.ts` (no `@/`).
import { defineEnv } from "@wwchen/stack/env";
import { fragments } from "../stack/env.ts";

export const env = defineEnv({
  fragments,
  schema: {},
});
```

`next.config.app.ts` default-exports the app's own Next config, which the owned `next.config.ts` imports and wraps with `withStack`:

```ts
import type { NextConfig } from "next";

const appConfig: NextConfig = {};

export default appConfig;
```

## Versioning

The package, `@wwchen/stack-db`, `@wwchen/stack-auth`, `@wwchen/stack-notify`, `@wwchen/stack-infra`, `@wwchen/stack-upgrade`, the Copier template and the shared CI workflow share one version, tagged `vX.Y.Z`. Releases are published to npm with provenance.
