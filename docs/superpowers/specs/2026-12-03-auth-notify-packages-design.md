# Auth and notify as their own packages

Date: 2026-12-03 · Status: proposed

## Why

The repository becomes a suite of packages an app picks from, named `@wwchen/stack-<name>`. Each package defines an interface, ships providers behind it, and depends only on other packages' interfaces, enforced by tooling. Auth and mail go first, as `@wwchen/stack-auth` and `@wwchen/stack-notify`. Passwords join the auth interface, so no app calls Better Auth directly.

## Scope

In: the two packages, the password interface, migrating existing apps, releasing three packages, and the stack no longer depending on auth once the re-exports go.

Out: assume-roles and a template for apps without auth, such as an anonymous static site (later projects), splitting anything else, notify channels other than email, any change to schema, cookies or sign-in behaviour.

## Packages

| Package | From `packages/stack/src` | Depends on |
|---|---|---|
| `@wwchen/stack-notify` | `mail/` (Resend, the dev file sink, the sink readers) | nothing |
| `@wwchen/stack-auth` | `auth/**`, `http/rate-limit.ts`, `http/client-ip.ts` | `better-auth`, `zod`, notify; peers `next`, `drizzle-orm` |
| `@wwchen/stack` | the rest | auth, notify; no longer `better-auth` |

- Auth exports `.`, `./better-auth`, `./proxy`. Notify exports `.`.
- Neither package reads env vars; `stackEnvSchema` stays in the stack.
- The sink stays generic (first link of each message, nothing else). `waitForMagicLink` becomes `waitForLink`.
- Boundary: no `@wwchen/stack` in any dependency section (a test checks), `rootDir` per package, pnpm's strict resolution. This is stricter than the suite's rule (`2026-12-03-suite-roadmap.md`: a package may depend on the core) only while the stack re-exports auth and notify, which would make a cycle; it relaxes when the re-exports go. Auth's tests get their own small PGlite and server-action helpers.

## Password interface

Opt-in as today (`betterAuthProvider({ emailAndPassword })`), reached through `StackAuth`:

- `signInWithPassword({ email, password })`: same `refused` for wrong password, unknown email or no password. Two budgets: per client address and per account (normalised email, default 10/hour). Better Auth's own limiter does not cover in-process calls.
- `password.has()` and `password.set({ currentPassword?, newPassword })` for the session's user:
  - no password: set;
  - current given: changed, or `wrong_password`;
  - none given, session under 15 min old (any sign-in method): reset;
  - otherwise `current_password_required`;
  - change or reset signs out other sessions.
  - Other codes: `invalid_password`, `unauthenticated`, `unavailable` (passwords off).
- Every Better Auth email-and-password route answers 404 via `disabledPaths`; a test fails if a Better Auth upgrade adds one.
- `instance` is deprecated, removed with the re-exports.

## Migrating existing apps

Apps' `package.json` and most auth-importing files are never rewritten by `copier update`, and the weekly upgrade can skip releases. So the migration runs from the target release's template: a task runs `stack migrate-suite`, which adds the `@wwchen/stack-*` packages at the stack's exact version and rewrites old import paths. It is idempotent, and its changes land in the normal upgrade PR.

- Release N: packages published, template uses them, migration task runs, old paths re-exported and deprecated as a safety net.
- Release N+1 or later (`feat!`): re-exports and `instance` removed.

## Release

- One version for all packages; release-please bumps each `package.json`.
- `release.yml`: `pnpm pack` (rewrites `workspace:*`), then `npm publish` each tarball, in the order notify, auth, stack. A version already on npm is skipped.
- Owner, once: publish a `0.0.0` placeholder of each new name by hand, then add the trusted publisher. This must happen right before merging release N, since the configuration expires after two days without a publish.

## The stack without auth

Auth is optional. The core is what a project with no optional packages gets: a Next.js app on Vercel with its GitHub repository, CI and upgrade workflow (the owner's definition). Everything else, including the database, becomes optional in later projects. When the re-exports go (N+1), `@wwchen/stack` stops depending on `@wwchen/stack-auth`, so an app without auth installs neither it nor Better Auth:

- `next/api`, `connections` and the CLI use small structural types defined in the stack (`{ getSession(headers) }`, a user table with a uuid `id`, `{ users }`) instead of importing auth's.
- Env: `coreEnvSchema` and its production-required list hold only what every app needs. Auth and notify export their own fragments (`authEnvSchema`, `notifyEnvSchema`, each with its production-required names), which the template spreads in. `stackEnvSchema` stays as a deprecated union of all three, so existing apps' `env.ts` keeps working.
- Until N+1 the stack still depends on auth, for the re-exports.

## Left to the builder

Package layout, test helper sharing, how the password members are typed, docs updates.
