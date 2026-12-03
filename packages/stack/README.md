# @wwchen/stack

Shared building blocks for Next.js 16 apps on Neon, Better Auth, Resend and lew-ds. Sign-in is [`@wwchen/stack-auth`](../auth) and mail is [`@wwchen/stack-notify`](../notify), released with this package under the same version. Apps are normally created from the Copier template in [wwchen/bootstrap-stack](https://github.com/wwchen/bootstrap-stack), which wires everything below; this README is the package's reference.

Requires Node 24. The peer dependencies are exact pins: `next`, `react`, `react-dom`, `drizzle-orm`, `@lew-ds/lds`, `@lew-ds/lds-react`, `@lew-ds/open-icons`; `typescript` takes patch releases (`~`), and `stack migrate-suite` parses the app's imports with it. `@electric-sql/pglite` and `@electric-sql/pglite-socket` are optional peers for tests and local development, and `storybook` and `@storybook/nextjs-vite` for an app's Storybook.

## Entry points

| Import | What it gives you |
|---|---|
| `@wwchen/stack/env` | `stackEnvSchema` and `stackEnv()`: the shared variables, validated; production requires `APP_URL` (derived on Vercel when unset), `DATABASE_URL`, `BETTER_AUTH_SECRET`, `RESEND_API_KEY`, `EMAIL_FROM`. `SKIP_ENV_VALIDATION=1` skips it in builds (never at production runtime). |
| `@wwchen/stack/db` | the pooled client, `migrationStatus`, the dev-database guard that refuses production |
| `@wwchen/stack/db/testing`, `/db/testing/isolate` | test databases: PGlite by default, a real Postgres when `TEST_DATABASE_URL` is set |
| `@wwchen/stack/mail` | deprecated: re-exports [`@wwchen/stack-notify`](../notify); import that instead |
| `@wwchen/stack/auth` | deprecated: re-exports [`@wwchen/stack-auth`](../auth); import that instead |
| `@wwchen/stack/auth/better-auth` | deprecated: re-exports `@wwchen/stack-auth/better-auth`; import that instead |
| `@wwchen/stack/auth/proxy` | deprecated: re-exports `@wwchen/stack-auth/proxy`; import that instead |
| `@wwchen/stack/next` | `withStack(appConfig)` for `next.config.ts`, `apiHandler` and `readJson`, `cronRoute` (answers 500 when the job returns `alerting: true`) and `healthRoute` |
| `@wwchen/stack/connections` | connected accounts (not sign-in): `connectionTable`, `createConnections` (start and callback route handlers, `token`, `list`, `connected`, `disconnect`), the `ConnectionProvider` type each app implements for its own services, AES-256-GCM token encryption under `TOKEN_ENCRYPTION_KEY` |
| `@wwchen/stack/jobs` | multi-person scheduled jobs: `failingSince` and `isNewFailure` (alert on a failure's first 24 hours only), `mapLimit` |
| `@wwchen/stack/ui`, `/ui/icons`, `/ui/globals.css`, `/ui/app.css` | lew-ds wiring, theme cookie, icon sprite and its usage check, and the CSS partials |
| `@wwchen/stack/storybook` | an app's Storybook set up as its root layout sets up a page: `stackPreview({ icons, fontVariable, bodyClassName })` (the `<html>` theme classes with a light/dark toolbar, the icon sprite, a logging stand-in for the App Router's `useRouter()`, the viewports), and `PHONE` and `SMALL_PHONE` story globals |
| `@wwchen/stack/configs/tsconfig.next.json`, `/configs/biome.json`, `/configs/vitest` | shared tool configs, consumed with `extends` or an import |
| `@wwchen/stack/testing/next` | tests only: `inServerAction` runs a function in a real Next server-action scope, `thrownBy` reads a `redirect()`/`notFound()` |

The deprecated paths still work in this release; a later release removes them. They are deprecated in this documentation only: each re-exports its package with `export *`, which does not carry `@deprecated` to the names, so an editor does not strike them through. `stack migrate-suite` moves an app's imports off them. Sign-in never creates users: every user is added first (`stack user:create`), has an email, and the email is unique, trimmed and lower-cased.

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
| `stack vercel-build` | Vercel's build command: migrate the deployment's database, then `next build` |
| `stack doctor` | read-only audit of the linked Vercel project (framework, Neon integration, shared secrets, database variables); exits 1 on an error |
| `stack user:create <email> [--admin] [--preview]` | adds a user through the app's `src/lib/auth.ts`; `--preview` adds your own email to the shared `preview` branch so you can sign in on a preview (`docs/runbook.md`, "Signing in on a preview") |
| `stack user:role <email> <admin\|user> [--preview]` | changes a user's role through the app's `src/lib/auth.ts`; never leaves the app without an admin |
| `stack sync-blocks [--check]` | refreshes the stack blocks in `AGENTS.md`, `CLAUDE.md`, `.gitignore`, `.env.example` |
| `stack migrate-suite [--expect <version>]` | moves the app onto `@wwchen/stack-auth` and `@wwchen/stack-notify`: adds them to `package.json` and the suite's packages to `pnpm-workspace.yaml`'s `minimumReleaseAgeExclude` (where the app has that list, or sets `minimumReleaseAge`), rewrites import and export specifiers of the old paths (and `vi.mock`-style module names), sorts the imports it touched with the app's Biome, and adds `rateLimit` to `src/db/schema.ts` and `src/lib/auth.ts` when they have the template's shape (otherwise prints the lines to write, and exits non-zero when the auth provider gets `authTables()`'s `rate_limit` table that the schema does not export, since sign-in would answer `unavailable`); changes nothing on an app already moved. `--expect` refuses unless the installed stack is that version |

`NEON_PROJECT_ID` comes from the environment; nothing in the package names a project or domain.

## Versioning

The package, `@wwchen/stack-auth`, `@wwchen/stack-notify`, the Copier template and the shared CI workflow share one version, tagged `vX.Y.Z`. Releases are published to npm with provenance.
