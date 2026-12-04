# @wwchen/stack-auth

Sessions and invite-only sign-in for Next.js apps: `createAuth` over a provider, the Better Auth provider that runs in the app over its own database, and the `proxy.ts` helpers. Sign-in never creates users: every user is added first, has an email, and the email is unique, trimmed and lower-cased.

Peers: [`@wwchen/stack`](../stack) and [`@wwchen/stack-db`](../db), at this package's version, and `next` and `drizzle-orm`, at the exact versions in this package's `package.json`. Mail goes out through [`@wwchen/stack-notify`](../notify).

| Import | What it gives you |
| --- | --- |
| `@wwchen/stack-auth` | `createAuth`: sessions, `gate({ admin })` (the session gate for `apiHandler`: 401 without a session, 404 to a non-admin on an admin gate), sign-in and sign-out, password sign-in and changes (`signInWithPassword`, `password.has`, `password.set`), `PasswordSetResult`, `PASSWORD_ROUTES` (Better Auth's password routes, none served over HTTP), `waitForMagicLink` for tests and e2e |
| `@wwchen/stack-auth/better-auth` | `betterAuthProvider` (magic link, optional Google for existing users, opt-in `emailAndPassword` reached through `createAuth`'s `signInWithPassword` and `password`), `authTables`, the user-management errors |
| `@wwchen/stack-auth/env` | `authEnv`, the env fragment for `defineEnv`: `BETTER_AUTH_SECRET` (required in production), `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` (both or neither); `authTestEnv`, a test-only secret for Vitest's `test.env` |
| `@wwchen/stack-auth/proxy` | `sessionProxy` and `proxyMatcher` for the app's `src/proxy.ts` |
| `@wwchen/stack-auth/stack` | `authSettings({ auth })` for the app's `stack.config.ts`, and the default export, sign-in's factory, which needs those settings: the `user:create` and `user:role` commands, its `stack doctor` check, and sign-in's agent rules and `.env.example` variables, written by `stack sync`; `auth` loads the app's auth object, only when a command runs |

An app reaches Better Auth only through `createAuth`: the provider does not hand out the instance behind it. A session carries `createdAt`, when it signed in, which decides whether a password may be replaced without the current one.

## What it adds to an app

- Commands: `stack user:create` and `stack user:role` (below).
- A `stack doctor` check: a warning when `BETTER_AUTH_SECRET` or `GOOGLE_CLIENT_SECRET` is one variable for Production and Preview.
- Files it owns, written by `stack sync` and recorded in `stack.files.json`: `src/proxy.ts`, `src/app/api/auth/[...all]/route.ts` and `src/app/(auth)/actions.ts`.
- Blocks in `AGENTS.md`, `CLAUDE.md` and `.env.example`, and its env fragment, `authEnv`, in the generated `src/stack/env.ts`.
- No build step. It needs its settings in `stack.config.ts` and refuses to build without them.

## Commands

With `defineStack({ settings: [authSettings({ auth: () => import("./src/lib/auth.ts").then((m) => m.auth) })] })` in the app's `stack.config.ts`:

| Command | Does |
|---|---|
| `stack user:create <email> [--admin] [--preview]` | adds a user through the app's auth object; `--preview` adds your own email to the shared `preview` branch so you can sign in on a preview (`docs/runbook.md`, "Signing in on a preview") |
| `stack user:role <email> <admin\|user> [--preview]` | changes a user's role through the app's auth object; never leaves the app without an admin |

Both work on your Neon dev branch, as `stack with-neon` does, unless `DATABASE_URL` or `ENV_FILE` names another database; the app's `.env` fills in only what is still unset.

`stack doctor` (from [`@wwchen/stack-infra`](../infra)) runs auth's check too: a warning when `BETTER_AUTH_SECRET` or `GOOGLE_CLIENT_SECRET` is one variable for Production and Preview.
