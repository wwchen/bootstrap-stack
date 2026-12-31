# @wwchen/stack

Shared building blocks for Next.js 16 apps, and the `stack` command that runs the packages an app composes. The database is [`@wwchen/stack-db`](../db), sign-in is [`@wwchen/stack-auth`](../auth), mail is [`@wwchen/stack-notify`](../notify), hosting on Vercel is [`@wwchen/stack-infra`](../infra) and the front end (lew-ds, Tailwind, Storybook) is [`@wwchen/stack-fe`](../fe), released with this package under the same version, as is [`@wwchen/stack-upgrade`](../upgrade), which moves an app onto a release. Apps are normally created from the Copier template in [wwchen/bootstrap-stack](https://github.com/wwchen/bootstrap-stack), which wires everything below; this README is the package's reference.

Requires Node 24. The peer dependencies are exact pins: `next`; `typescript` takes patch releases (`~`).

## Entry points

| Import | What it gives you |
|---|---|
| `@wwchen/stack` | `defineStack({ settings })` for the app's `stack.config.ts`, with the core's own settings, `coreSettings({ allowedOrigins })` ("Other origins", below), and the types a package implements for it (`StackPackage`, `Command`, `BuildStep`, `DoctorCheck`, `EnvFragment`, `Gate`, `HealthCheck`, `SettingsExport`, …), and those of `stack launch` (`LaunchRun`, `LaunchPart`, `LaunchTool`, `LaunchVariable`, `LaunchStep`, `LaunchState`, `LaunchQuestion`) |
| `@wwchen/stack/env` | `defineEnv({ fragments, schema })`: the app's variables, validated, from each package's env fragment plus the app's own `schema` (a name defined twice is an error naming both); `coreEnv`, the shared variables (production requires `APP_URL`, derived on Vercel when unset). `SKIP_ENV_VALIDATION=1` skips it in builds (never at production runtime). |
| `@wwchen/stack/next` | `withStack(appConfig, { config, tracing })` for `next.config.ts` (the security headers and, on a production build, the `Content-Security-Policy`, with the origins `config` lists), `apiHandler({ label, gate }, fn)` (the `Gate` decides the caller: its 401 answers `unauthenticated`, its 404 `not_found`, its principal reaches `fn`) and `readJson`, `cronRoute` (answers 500 when the job returns `alerting: true`) and `healthRoute({ token, checks })` (each `HealthCheck`'s fields join the answer for the token) |
| `@wwchen/stack/http` | `safeNext(raw, fallback?)` (a `?next=` kept only when it is a path on this site of at most 2,048 characters) `clientIp(headers, hops)` (the caller, read from `X-Forwarded-For` counted from the right), `isSameOrigin(request)` (a request from this app's own pages: `Origin` matches the host addressed, or with no `Origin`, `Sec-Fetch-Site: same-origin`) and `isJsonRequest(request)` (media type `application/json`, parameters allowed) |
| `@wwchen/stack/vercel` | the linked Vercel project's metadata through the Vercel CLI, for a package's `stack` command: `linkedProject` (`.vercel/project.json`), `vercelApi`, `listEnvs` and `envVarMeta` (each variable's metadata, never its value), `readJsonFile`; never part of the app's runtime |
| `@wwchen/stack/jobs` | multi-person scheduled jobs: `failingSince` and `isNewFailure` (alert on a failure's first 24 hours only), `mapLimit` |
| `@wwchen/stack/configs/tsconfig.next.json`, `/configs/biome.json`, `/configs/vitest` | shared tool configs, consumed with `extends` or an import; `/configs/vitest` is `stackVitestConfig(overrides, { fragments })`, whose `fragments` are required (an app passes the generated `src/stack/env.ts`'s, whatever packages it has, so each package's test values reach its tests; a package's own test config passes its own list or `[]`) |
| `@wwchen/stack/testing/next` | tests only: `inServerAction` runs a function in a real Next server-action scope, `thrownBy` reads a `redirect()`/`notFound()` |

Sign-in and mail are [`@wwchen/stack-auth`](../auth) and [`@wwchen/stack-notify`](../notify). Sign-in is invite-only unless the app opens sign-up: a user is added first (`stack user:create`, or `stack user:first-admin` for the first admin; `@wwchen/stack-auth`'s commands, with `stack user:role` and `stack user:remove`) or, where sign-up is open, signs up by proving they hold their address. Every user has an email, and the email is unique, trimmed and lower-cased.

## The `stack` command

| Command | Does |
|---|---|
| `stack check` | runs `stack sync --check`, then every composed package's checks in package order (the core's for a `Content-Security-Policy` of the app's own, "Other origins", below; each package's check of the files it reads from the app, below; and the database package's `db:check` among them), all of them even after a failure; names each failure as `<package>: <check>: <message>` and exits 1 if any failed; app CI runs it |
| `stack sync [--check]` | writes each composed package's marked block (`stack` first, then the packages in the order `package.json`'s dependencies need) in `AGENTS.md`, `CLAUDE.md`, `.gitignore`, `.env.example`, and each `.gitignore` block again in `.vercelignore`, because `vercel deploy` uploads the app's folder and never reads `.gitignore`; the files each package owns, recorded in `stack.files.json`; and the generated modules `src/stack/env.ts` (the `fragments` the app's `defineEnv` and `stackVitestConfig` take), `src/stack/health.ts`, `src/stack/next.ts` and `src/stack/settings.ts` (the settings in force, from `stack.config.ts`, below). It removes the block and the files of a package the app no longer composes, saying each one it removes; `--check` exits 1 when anything is missing, stale or orphaned. It refuses, changing nothing, an existing file at an owned path that `stack.files.json` does not record (move your code out of it or delete it), and a path two packages own. `stack sync-blocks` is the same command under a second name, which the copier-update workflow and the tests of apps made before 0.11 run; the bare `stack` lists it once, as `sync` |

The `stack` command finds the app's packages in `package.json`: each package in its `dependencies` or `devDependencies` whose `package.json` has `exports["./stack"]` is composed, and the core reads nothing else of a package but npm's fields.

Any dependency that exports `./stack` is composed, whoever publishes it, and is held to the suite's version: `stack` runs nothing until it is at the version `@wwchen/stack` is.

It runs only from the app's root: a folder with no `package.json` is refused, with nothing written. It refuses, one line per problem with its fix and exit 1, a stack peer the app does not list, a listed package that is not installed, two versions of the suite and a dependency cycle. Each stack package the app's `package.json` lists adds its own commands: `@wwchen/stack-db` gives the Neon branch and migration commands (`stack with-neon`, `stack dev`, `stack dev-setup`, `stack run`, `stack neon`, `stack db:check`, `stack db:generate`, `stack db:upgrade`), `@wwchen/stack-auth` gives `stack user:create`, `stack user:first-admin`, `stack user:role` and `stack user:remove`, and `@wwchen/stack-infra` gives `stack vercel-build`, `stack doctor` and `stack launch` (their READMEs). When two composed packages give one command, `stack` runs nothing and names both; so too for a package whose `./stack` entry's default export is not a factory, or whose factory throws or returns something other than a package named as its `package.json`.

The core owns `next.config.ts` (the app's own Next config is in `next.config.app.ts`) and `src/app/api/health/route.ts` in an app (the route imports the app's `src/lib/env.ts`, and `next.config.ts` its `next.config.app.ts`: "Files the app writes", below), and its blocks hold the rules every app follows. It has no database code, text or variable. The core gives `stack doctor` one check of its own: a warning when `CRON_SECRET` is one variable for Production and Preview, so a preview never holds production's secret. Each composed package checks its own variables (`@wwchen/stack-db` the database's and the Neon integration's, `@wwchen/stack-auth` sign-in's secrets, `@wwchen/stack-notify` `RESEND_API_KEY`).

A command receives a `CommandContext`: `cwd`, `env`, `log`, `error`, `importApp`, the composed `packages`, `exec` (a program with an argument array, which can write a secret to its `input`, hand it the terminal with `inherit`, or keep its stderr off the screen and hand it back with `quiet`) and `ask`, a question at the terminal, whose answer can be hidden and is undefined when there is no terminal.

The core's part in [`stack launch`](../infra/README.md#stack-launch), a command of `@wwchen/stack-infra`: `CRON_SECRET`, when `vercel.json` has a cron, and `HEALTH_TOKEN`, when a package has a health check, each made for Production and for Preview and stored so that it can be read.

### `stack.config.ts`

`stack.config.ts` gives the core and the listed packages their settings, each through its package's helper (`defineStack({ settings: [coreSettings({ … }), authSettings({ … })] })`). It is optional, and so is `coreSettings`: the template writes the file for every app, and an app without one has the core's defaults. `stack` refuses settings for a package `package.json` does not list. A package that needs settings and has none refuses to build, saying what to write, and a value its package refuses stops every `stack` command, with a line that names the setting and the value.

The running app never loads `stack.config.ts`. `stack sync` writes what it needs, defaults included, into `src/stack/settings.ts`, one export per package that has something for it (`coreConfig`; `authConfig` with `@wwchen/stack-auth`), so a change to `stack.config.ts` takes effect once `stack sync` has run, and `stack check` fails until it has, naming the file. The file is committed and a page may import it, so it holds no secret.

A package gives its share as `runtime.settings` in what its `./stack` entry returns, beside `runtime.env`, `runtime.health` and `runtime.tracing`: `{ name, type, value }`, the export's name, its type (`{ from, name }`) and the resolved settings. The value is plain data, and `stack sync` refuses one that JSON would change. A file a package owns has the same text in every app: one that follows a setting imports it from `src/stack/settings.ts`, as `next.config.ts` imports `coreConfig`.

## Other origins

On a production build, a preview's included, the stack sends a `Content-Security-Policy` that lets a page load from the app's own origin alone, and the browser refuses the rest: an image, a script or a frame from another site, or a `fetch` to one. An app lists the other origins its pages load from in `stack.config.ts`, by kind, then runs `stack sync`:

```ts
import { coreSettings, defineStack } from "@wwchen/stack";

export default defineStack({
  settings: [
    coreSettings({
      allowedOrigins: {
        images: ["https://images.example.com"],
        frames: ["https://player.example.com"],
      },
    }),
  ],
});
```

| Key | Directive | What it covers |
|---|---|---|
| `images` | `img-src` | `<img>`, CSS images, favicons |
| `scripts` | `script-src` | `<script src>` |
| `styles` | `style-src` | stylesheets |
| `fonts` | `font-src` | font files |
| `frames` | `frame-src` | `<iframe>` |
| `media` | `media-src` | `<video>`, `<audio>` |
| `connect` | `connect-src` | `fetch`, `EventSource`, `WebSocket` |
| `forms` | `form-action` | where a form posts, and where the answer to a form redirects |

**`pnpm dev` sends no policy**, because the dev server cannot run under it: a page that works there may still be missing an origin. A production build has the policy, and so does a Vercel preview, so open the page on one of them (`pnpm build && pnpm start`, or the pull request's preview) before you count an origin as listed. The browser's console names what it refused and the directive that refused it. On a preview the console also names Vercel's toolbar, which loads from `https://vercel.live`; it is not the app's, so leave it out.

- **An entry is an origin:** `https://`, a host in lower case, and a port only where it is not 443. `connect` takes `wss://` too. A path, a trailing slash, a wildcard, credentials, a default port and a scheme alone (`data:`, `blob:`, `https:`) are refused, and so is a key the table does not have. Where the entry has a plain form, the message gives it: `stack.config.ts: coreSettings allowedOrigins.images "https://images.example.com/a.png" is not an origin: write "https://images.example.com".`
- **An entry only adds.** It comes after what its directive already allows: the app's own origin, inline scripts and styles, and `data:` images. With nothing listed, no other origin is allowed.
- **`scripts` opens the app to whoever serves the origin.** Any script from it runs with the page's own rights: it reads what the person on the page sees, and acts as them. List only an origin whose every script you trust, never a public package CDN, which serves anyone's.
- **`forms` covers the redirect too.** Browsers check where the answer to a form sends the person, so a form posted to a route of the app's own that redirects to another site needs that site here. A server action's redirect needs it only where the form is posted before the page's JavaScript loads, or without any. A link is never checked.
- **`next/image` needs `images.remotePatterns`, not this.** It serves a remote image from the app's own origin, so its hosts go in the app's Next config, `next.config.app.ts`. `next/font` downloads its fonts at build time and needs neither.

**No code sets the policy.** One set anywhere else can replace the whole of the stack's, every directive with it, so an app widens it here and nowhere else. `withStack` throws on a `Content-Security-Policy` in `next.config.app.ts`'s `headers()`, under `pnpm dev` as in a build. `stack check` fails on one in `vercel.json`'s `headers`, and on the header's name as a string in any TypeScript or JavaScript file under `src/` that `stack sync` does not write: a route handler, a page, a request hook of the app's own (`src/middleware.ts`, or `src/proxy.ts` without `@wwchen/stack-auth`, which owns that file). Each message names the file. A policy added to a file `stack sync` writes, `next.config.ts` or sign-in's `src/proxy.ts` among them, gets no such message: `stack check` calls the file stale, and `stack sync` writes over it, policy and all. `@wwchen/stack-upgrade`, which `copier update` runs before `stack sync`, leaves a line for a policy in either of those two, and for `cspConnectSrc`, an option `withStack` does not take, in `next.config.ts`: its origins go under `connect`. `Content-Security-Policy-Report-Only` refuses nothing and is the app's to use, and so is any other security header, which `next.config.app.ts` may replace. What the setting cannot say (a wildcard host, a stricter policy for one route) is added here, upstream.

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

The package, `@wwchen/stack-fe`, `@wwchen/stack-db`, `@wwchen/stack-auth`, `@wwchen/stack-notify`, `@wwchen/stack-infra`, `@wwchen/stack-upgrade`, the Copier template and the shared CI workflow share one version, tagged `vX.Y.Z`. Releases are published to npm with provenance.
