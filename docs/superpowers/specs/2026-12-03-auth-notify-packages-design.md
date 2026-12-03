# Auth and notify as their own packages

Date: 2026-12-03 · Status: proposed

## Intent

The repository is becoming a suite of packages that together bootstrap a new app (auth, notify, design, db and so on), from which an app takes what it needs. Today everything ships as one package, `@wwchen/stack`: its modules are separated by subpath exports, but nothing stops one module from importing another's internals, and every app installs every module's dependencies (Better Auth among them) whether it uses them or not.

This change is the first step: auth and mail move into their own packages, `@wwchen/stack-auth` and `@wwchen/stack-notify`. Every package in the suite is named `@wwchen/stack-<name>` (the owner's choice), so the family reads and sorts together; `@wwchen/stack` keeps its name, so existing apps do not break, and shrinks into the suite's core as later packages move out. It sets the pattern every later split follows: a package defines an interface, ships one or more providers behind it, and depends only on other packages' interfaces, never on their providers or internals. Because an app may pick packages à la carte, the boundaries must be enforced by tooling, not by convention.

It also closes the one place the auth abstraction leaks today: an app that keeps passwords has to call Better Auth directly (`betterAuthProvider(...).instance.api.*` and `instance.$context.internalAdapter`) for password sign-in and password changes. Passwords become part of the auth interface.

## Goals

- `@wwchen/stack-notify`: the email interface (`Mailer`, `send({ to, subject, text })`) with two providers, Resend and the dev file sink.
- `@wwchen/stack-auth`: the auth interface (`AuthProvider`, `createAuth`, `StackAuth`, the types), the Better Auth provider, the session proxy, and the helpers auth owns (rate limit, client IP, `safeNext`).
- Auth depends on notify's interface only, to send magic links.
- Neither new package imports `@wwchen/stack` or any file outside its own directory. A violation fails the build.
- Password sign-in, set, change and reset are part of `StackAuth`, so no app needs the Better Auth instance.
- Apps on `@wwchen/stack` upgrade without changing any code: the old import paths keep working for a deprecation window (approach A, below).

## Non-goals

- Assuming roles in lower environments. That is the next project, and it builds on the auth package this one creates.
- Splitting db, env, design (`ui`, `storybook`), connections, jobs, the Next helpers or the CLI. They stay in `@wwchen/stack` for now.
- Channels other than email in notify. It is email only; the name leaves room for more.
- Any change to the database schema, cookies, sign-in routes or what a user sees.
- Making the session proxy provider-agnostic (it names Better Auth's cookie). It moves as is.

## Anti-goals: a failure even if it works

- An app's upgrade PR needs a hand edit to `package.json`, or an app behaves differently after upgrading: sign-in, rate limits, cookies, tables or migrations change.
- `@wwchen/stack-auth` or `@wwchen/stack-notify` reaches into `@wwchen/stack`, or notify knows anything about sign-in.
- Password support opens a new HTTP route. Passwords stay in-process only; `/api/auth/sign-in/email`, `/change-password` and `/verify-password` still answer 404.
- The split leaves two copies of a module with state (the rate limiter's in-memory store) so that a re-export and a direct import count against different budgets.

## Constraints

- Repository rules (`CLAUDE.md`): no downstream app is named anywhere in the repository or on GitHub; conventional-commit PR titles; no hard-wrapped prose; the gate is `pnpm lint`, `pnpm typecheck`, `pnpm test` and `node scripts/check-example.mjs`.
- pnpm workspace (`packages/*`): pnpm refuses an import of a package that is not a declared dependency, which is what enforces "auth cannot use what it did not declare".
- Releases: release-please keeps one version (`.release-please-manifest.json` at `.`) for `packages/stack/package.json` and `copier.yml`'s `stack_version`, and `.github/workflows/release.yml` publishes `@wwchen/stack` to npm through trusted publishing (OIDC).
- The Copier template (`template/`) and the example it must regenerate exactly (`examples/basic`, checked by `scripts/check-example.mjs`).
- Pre-1.0 with `bump-minor-pre-major`: a breaking change is a minor bump.

## Approaches

- **A. New packages, old paths re-exported for a deprecation window (picked).** `@wwchen/stack-auth` and `@wwchen/stack-notify` are real packages; `@wwchen/stack/auth`, `/auth/better-auth`, `/auth/proxy` and `/mail` become thin re-exports for the release that introduces the packages and the one after, then are removed in a `feat!` release. Existing apps upgrade without code changes and move their imports when convenient. Cost: until removal, the re-exports are a back door around the boundary.
- **B. Clean break.** The modules move and the old paths disappear in the same release; each app fixes its imports in that upgrade. Enforced from day one, at the cost of a forced migration in every app.
- **C. `@wwchen/stack` as an umbrella that depends on everything.** Rejected: it works against taking packages à la carte.

The owner picked A, and asked for the password interface to be in scope.

## Design

### Packages and dependencies

```
@wwchen/stack-notify   ← no workspace dependencies
@wwchen/stack-auth     → @wwchen/stack-notify (Mailer type)
@wwchen/stack    → @wwchen/stack-auth, @wwchen/stack-notify (re-exports; types used by connections, next/api, the CLI)
```

| Package | Contents (from `packages/stack/src`) | Dependencies | Peer dependencies |
|---|---|---|---|
| `@wwchen/stack-notify` | `mail/index.ts`: `Mail`, `Mailer`, `createMailer`, `mailerFromEnv`, the sink readers | none (`fetch`, `node:fs`) | none |
| `@wwchen/stack-auth` | `auth/**` (`index.ts`, `types.ts`, `safe-next.ts`, `proxy.ts`, `better-auth/**`), `http/rate-limit.ts`, `http/client-ip.ts` | `better-auth`, `zod`, `@wwchen/stack-notify` | `drizzle-orm`, `next` |
| `@wwchen/stack` | everything else; `http/guards.ts` stays (used by `next/api`, `next/cron`, `next/health`) | drops `better-auth`; adds `@wwchen/stack-auth`, `@wwchen/stack-notify` | unchanged |

Exports:

- `@wwchen/stack-notify`: `.`.
- `@wwchen/stack-auth`: `.` (the interface, `createAuth`, `rateLimit`, `clientIp`, `safeNext`), `./better-auth` (the provider, `authTables`, the user errors), `./proxy` (`sessionProxy`, `proxyMatcher`, kept apart so the proxy bundle never loads the provider or the database).

Inside the stack, `connections` imports `safeNext` and the `AuthTables` type from `@wwchen/stack-auth`; `next/api` and `cli/user-create` import their types from it.

### How the boundary is enforced

1. pnpm's strict `node_modules`: a package can import only what its `package.json` declares. `@wwchen/stack-auth` does not declare `@wwchen/stack`, and `@wwchen/stack` no longer declares `better-auth`.
2. Each new package's `tsconfig` sets `rootDir` to its own `src`, so a relative import that climbs out of the package (`../../stack/src/...`) fails `tsc`.
3. A test in each new package asserts its `package.json` declares no `@wwchen/stack` dependency in any section, `devDependencies` included, so the rule is visible in the test suite and not only implied by the tooling. A dev dependency on the stack would also make a workspace cycle (stack → auth → stack) and force the stack to build before auth's tests.

Consequence for tests: auth's tests cannot use the stack's `startTestDatabase` (`src/db/testing`) or `inServerAction` (`src/testing/next`). Auth gets a small test-only harness of its own: PGlite with the four auth tables, and a copy of the server-action request-scope helper. Duplicating test code is the accepted cost of the boundary (my call).

### Environment

`@wwchen/stack-auth` and `@wwchen/stack-notify` read no environment variables; they take options. `stackEnvSchema` stays in `@wwchen/stack` unchanged, including `BETTER_AUTH_SECRET`, `RESEND_API_KEY`, `EMAIL_FROM` and `MAGIC_LINK_SINK_PATH`. `mailerFromEnv` moves to notify with the same signature: it takes an env-shaped object, it does not read `process.env`.

### Notify

The same behaviour as today, moved:

- Resend: one `fetch` to Resend's HTTP API, a 10 s timeout, a refusal's reason logged with addresses redacted.
- The sink (every environment but production): appends the first URL of each message to a file and nothing else, never the body or the address. This is a generic "dev file sink"; that sign-in is its main user is not notify's business.
- The readers become `countSinkLines(path)` and `waitForLink(path, afterLine, timeoutMs)`. The stack's `/mail` re-export keeps `waitForMagicLink` as an alias of `waitForLink` for the deprecation window.

### Auth: the password interface

Password support stays opt-in (`betterAuthProvider({ emailAndPassword })`). What changes is that the app reaches it through `StackAuth`, never through the Better Auth instance.

`AuthProvider` gains an optional capability, present only when the provider was configured with passwords:

```ts
password?: {
  /** Signs in and sets the session cookie (in a server action). */
  signIn(email: string, password: string, headers: Headers): Promise<"signed_in" | "refused">;
  has(userId: string): Promise<boolean>;
  /** Set, change or reset the password of the session these headers carry. */
  set(input: { headers: Headers; currentPassword?: string; newPassword: string }): Promise<PasswordSetResult>;
};

type PasswordSetResult =
  | { ok: true; outcome: "set" | "changed" | "reset" }
  | { ok: false; code: "current_password_required" | "wrong_password" | "invalid_password" | "unauthenticated" | "unavailable" };
```

`StackAuth` gains:

- `signInWithPassword({ email, password })` → `AuthResult`. Spends a **password budget** separate from the magic-link budget (so mistyped passwords never lock someone out of the link that replaces a forgotten password), counted under `/api/auth/sign-in/email`. New `createAuth` option `passwordRateLimitPerHour`, defaulting to `rateLimitPerHour`. A wrong password, an unknown email and a user without a password all answer the same `refused` code, so the form cannot test addresses. Better Auth failing answers `unavailable`. `AuthErrorCode` gains `"refused"`.
- `password.has()` (false when there is no session or no password capability) and `password.set({ currentPassword?, newPassword })`, both for the signed-in caller; the user is the session's, never a caller-supplied id. `set`'s rules, which match what the existing in-app implementation does today:
  - no password yet: set outright (signing in proved who they are);
  - a password, and the current one given: changed if it matches, else `wrong_password`;
  - a password, no current one, and the session younger than the reset window: replaced (the forgotten-password path: sign in with a magic link, then set a new one). Any session created inside the window counts, a Google sign-in included: Better Auth does not record how a session started, and a Google sign-in for an added user already proves control of that user's verified email. This is what the existing in-app implementation does (my call to keep it);
  - otherwise `current_password_required`;
  - a change or a reset deletes every other session of that user;
  - a length outside the configured bounds: `invalid_password`.
- New `createAuth` option `passwordResetWindowSeconds`, default 900 (the magic link's own lifetime).

Calling these when the provider has no password capability answers `{ ok: false, code: "unavailable" }`; `set` with no session answers `unauthenticated`.

`BetterAuthProvider.instance` stays exported during the deprecation window, marked `@deprecated`, and is removed with the re-exports. The 404 on Better Auth's HTTP password routes is unchanged.

### The deprecation window, and how existing apps cross it

An existing app's `package.json` is scaffold-once, and its upgrade workflow (`template/.github/workflows/copier-update.yml`, run from the app's own copy, i.e. the previous release's) only bumps dependencies the app already declares. So the stack-owned template files (`src/proxy.ts`, `src/app/(auth)/actions.ts`, `tests/unit/proxy.test.ts` and the like) cannot import a new package in the same release that introduces it: the app would not declare it, and pnpm would refuse the import.

- Release N (this change, a minor): the new packages are published; `@wwchen/stack/auth`, `/auth/better-auth`, `/auth/proxy` and `/mail` re-export them, each re-exported symbol marked `@deprecated` with its new path; `instance` marked `@deprecated`. The stack-owned template files keep the `@wwchen/stack/*` paths. The scaffold-once `package.json.jinja` already lists the new packages, so a new app declares them from N. `copier-update.yml` learns to add, and pin at the stack's exact version, every `@wwchen/` package the stack itself depends on, whether or not the app declares it yet.
- Release N+1: the app's upgrade now runs N's workflow, which adds the new packages to its `package.json` at N+1's version. The stack-owned template files switch to the new packages.
- Release N+2 (`feat!`): the re-exports and `instance` are removed.

Every `@wwchen/` package is pinned at one exact version in an app, the same one the stack depends on, so pnpm installs one copy of each: one rate-limit store, and `instanceof DuplicateUserError` works across them.

A re-export is `export * from "@wwchen/stack-auth"`-style, never a copy, so a re-exported `rateLimit` and a direct one share a single module and a single budget store.

### Versioning and release

One version for all three packages, as today for one: the suite is released together, and the template keeps a single `stack_version` answer.

- `release-please-config.json`: `packages/auth/package.json` and `packages/notify/package.json` join `extra-files`.
- `@wwchen/stack` depends on `@wwchen/stack-auth` and `@wwchen/stack-notify` at exactly its own version (`workspace:*` in the repo, which pnpm rewrites to the exact version on publish).
- `release.yml` publishes with `pnpm publish` (today it is `npm publish`, which would ship a literal `workspace:*`), checks every package's version against the tag, and publishes notify, then auth, then stack, so the stack never reaches npm depending on a version that is not there. A package whose version is already on npm is skipped, so re-running the workflow by tag finishes a partial publish.
- **Owner step, once:** npm trusted publishing is configured on an existing package, so each new name needs a first publish by hand: the owner publishes a placeholder (`0.0.0`) of each from their own npm login, then adds the repository's release workflow as its trusted publisher. `docs/runbook.md` gets the steps. Release N cannot publish until this is done.

### Template and example

`package.json.jinja` lists both new packages at `{{ stack_version }}` from release N; the stack-owned files switch their imports in N+1 (above). `examples/basic` is regenerated from the template each time, and `check-example.mjs` must pass.

### Tests

Each module's tests move with it into its new package (`auth.test.ts`, `better-auth*.test.ts`, `users.test.ts`, `proxy.test.ts`, `rate-limit.test.ts`, `safe-next.test.ts`, `auth-tables-types.test.ts` to auth; `mail.test.ts` to notify). New tests cover the password interface (each `set` outcome, the reset window, other sessions revoked, the separate budget, `refused` identical for the three refusals, `unavailable` without the capability), the boundary test above, and a test that every old `@wwchen/stack` path still exports what it did (the upgrade promise).

## Left to the builder

- The exact layout of each new package (`src/`, `test/`, build script, `tsconfig.build.json`), following `packages/stack`'s.
- How shared test helpers (`test/helpers`, `test/setup`, the PGlite fixtures) are shared or copied between packages.
- Whether `StackAuth`'s password members are typed as always present (answering `unavailable`) or narrowed by the provider's type, as long as the runtime behaviour above holds.
- Documentation updates (`README.md`, `docs/upgrading.md`'s entry for the new import paths, the `CLAUDE.md` blocks the template ships).
