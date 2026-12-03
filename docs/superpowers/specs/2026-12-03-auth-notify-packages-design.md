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
- Apps on `@wwchen/stack` upgrade without anyone editing code by hand: their imports are rewritten for them, and the old import paths keep working for a deprecation window as a safety net (approach A, below).

What this project does not deliver yet: an app on `@wwchen/stack` still installs Better Auth, because the stack depends on `@wwchen/stack-auth` (for the re-exports during the window, and for the types `connections`, `next/api` and the CLI use), and `stackEnvSchema` still requires `BETTER_AUTH_SECRET`, `RESEND_API_KEY` and `EMAIL_FROM` in production. Isolation here means auth and notify cannot reach into the stack; the stack shedding auth comes later (see Open question).

## Non-goals

- Assuming roles in lower environments. That is the next project, and it builds on the auth package this one creates.
- Splitting db, env, design (`ui`, `storybook`), connections, jobs, the Next helpers or the CLI. They stay in `@wwchen/stack` for now.
- Channels other than email in notify. It is email only; the name leaves room for more.
- Any change to the database schema, cookies, sign-in routes or what a user sees.
- Making the session proxy provider-agnostic (it names Better Auth's cookie). It moves as is.

## Anti-goals: a failure even if it works

- An app's upgrade PR needs a hand edit to `package.json`, or an app behaves differently after upgrading: sign-in, rate limits, cookies, tables or migrations change.
- `@wwchen/stack-auth` or `@wwchen/stack-notify` reaches into `@wwchen/stack`, or notify knows anything about sign-in.
- Password support opens an HTTP route. Passwords stay in-process only: every Better Auth email-and-password route answers 404 (see "Routes not served").
- The split leaves two copies of a module with state (the rate limiter's in-memory store) so that a re-export and a direct import count against different budgets.

## Constraints

- Repository rules (`CLAUDE.md`): no downstream app is named anywhere in the repository or on GitHub; conventional-commit PR titles; no hard-wrapped prose; the gate is `pnpm lint`, `pnpm typecheck`, `pnpm test` and `node scripts/check-example.mjs`.
- pnpm workspace (`packages/*`): pnpm refuses an import of a package that is not a declared dependency, which is what enforces "auth cannot use what it did not declare".
- Releases: release-please keeps one version (`.release-please-manifest.json` at `.`) for `packages/stack/package.json` and `copier.yml`'s `stack_version`, and `.github/workflows/release.yml` publishes `@wwchen/stack` to npm through trusted publishing (OIDC).
- The Copier template (`template/`) and the example it must regenerate exactly (`examples/basic`, checked by `scripts/check-example.mjs`).
- Pre-1.0 with `bump-minor-pre-major`: a breaking change is a minor bump.

## Approaches

- **A. New packages, old paths re-exported for a deprecation window (picked).** `@wwchen/stack-auth` and `@wwchen/stack-notify` are real packages; `@wwchen/stack/auth`, `/auth/better-auth`, `/auth/proxy` and `/mail` become thin re-exports for at least the release that introduces the packages, then are removed in a `feat!` release. Existing apps' imports are rewritten by their upgrade (see the deprecation window); the re-exports catch anything the rewrite missed. Cost: until removal, the re-exports are a back door around the boundary.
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
  - a password, no current one, and the session younger than the reset window: replaced (the forgotten-password path: sign in with a magic link, then set a new one). Any session created inside the window counts, a Google sign-in included: Better Auth does not record how a session started, and a Google sign-in for an added user already proves control of that user's verified email. This is what the existing in-app implementation does (my call to keep it). The accepted risk: someone holding a session cookie stolen in its first 15 minutes can replace the password and sign the owner's other sessions out; the owner gets back in by magic link;
  - otherwise `current_password_required`;
  - a change or a reset deletes every other session of that user;
  - a length outside the configured bounds: `invalid_password`.
- New `createAuth` option `passwordResetWindowSeconds`, default 900 (the magic link's own lifetime).

Calling these when the provider has no password capability answers `{ ok: false, code: "unavailable" }`; `set` with no session answers `unauthenticated`.

Better Auth's own rate limiter runs only in its HTTP router (`onRequest` in `better-auth/dist/api/index.mjs`, 1.7.29); in-process `auth.api.*` calls skip it. So the stack's budgets are the only limit on password guesses, and a per-address budget alone lets someone rotating addresses guess one account without limit. `signInWithPassword` therefore spends two budgets: the caller's address (above) and the account, keyed on the normalised email (`passwordRateLimitPerAccountPerHour`, default 10). The account budget is spent for unknown emails too, so it says nothing about which exist. Spending someone's account budget locks only their password sign-in for the hour, never the magic link, which keeps its own budget (my call).

The email is normalised (`normaliseEmail`) before sign-in; a malformed one answers `refused` like any other refusal.

#### Routes not served

With `emailAndPassword` on, Better Auth 1.7.29 serves `/sign-in/email`, `/sign-up/email`, `/change-password`, `/verify-password`, `/request-password-reset`, `/reset-password`, `/reset-password/:token` and `/verify-email`. Today `createAuth`'s `NOT_SERVED` lists only the first, third and fourth; the others are inert (sign-up is off, no reset mail is configured) but reachable. All of them are passed to Better Auth's `disabledPaths`, which answers 404 in its router before anything else runs, whether or not passwords are on, and `NOT_SERVED` stays as the backstop for other spellings of a path. A test lists Better Auth's routes and fails when a version adds a password route not in the list.

`BetterAuthProvider.instance` stays exported during the deprecation window, marked `@deprecated`, and is removed with the re-exports. The 404 on Better Auth's HTTP password routes is unchanged.

### The deprecation window, and how existing apps cross it

Two facts shape this:

- An existing app's `package.json` and most files that import auth or mail are scaffold-once (`copier.yml`'s `_skip_if_exists`: `src/lib/auth.ts`, `src/lib/mail.ts`, `src/db/schema.ts`, `src/app/(auth)/sign-in/page.tsx`, `tests/**`), so `copier update` never rewrites them, and an app's own code imports the old paths too. Only `src/proxy.ts` and `src/app/(auth)/actions.ts` are stack-owned.
- An app's upgrade workflow (`copier-update.yml`) runs weekly and jumps to the latest release, so an app can skip a release. Nothing may depend on an app having taken a particular intermediate release.

So the migration runs from the new release's own template, not from the app's old workflow: `copier update` runs the template's `_tasks` from the release being moved to, after the workflow has already installed that release's stack. A new CLI command, `stack migrate-suite`, run as a task before `pnpm install`:

1. adds every `@wwchen/stack-*` package the installed stack depends on to the app's `package.json`, pinned at the stack's exact version, when missing;
2. rewrites the app's imports from the old paths to the new ones (`@wwchen/stack/auth` → `@wwchen/stack-auth`, `/auth/better-auth` → `@wwchen/stack-auth/better-auth`, `/auth/proxy` → `@wwchen/stack-auth/proxy`, `/mail` → `@wwchen/stack-notify`, `waitForMagicLink` → `waitForLink`) in every tracked `.ts`, `.tsx` and `.mts` file outside `node_modules`;
3. changes nothing on a second run.

The upgrade PR then carries the dependency and import changes, CI checks them, and a person reviews them like any other change in that PR. A person running `copier update` by hand without first upgrading the stack gets a task that stops with a message saying to upgrade `@wwchen/stack` first.

- Release N (this change, a minor): the new packages are published; the template imports them directly; `stack migrate-suite` exists and runs as a task. `@wwchen/stack/auth`, `/auth/better-auth`, `/auth/proxy` and `/mail` re-export the new packages, each symbol marked `@deprecated` with its new path, as a safety net for code the rewrite missed (a dynamic import, a path built from a string); `instance` is marked `@deprecated`.
- Release N+1 (`feat!`, or later): the re-exports and `instance` are removed. An app that skipped N gets the migration from N+1's task just the same.

Every `@wwchen/` package is pinned at one exact version in an app, the same one the stack depends on, so pnpm installs one copy of each: one rate-limit store, and `instanceof DuplicateUserError` works across them.

A re-export is `export * from "@wwchen/stack-auth"`-style, never a copy, so a re-exported `rateLimit` and a direct one share a single module and a single budget store.

### Versioning and release

One version for all three packages, as today for one: the suite is released together, and the template keeps a single `stack_version` answer.

- `release-please-config.json`: `packages/auth/package.json` and `packages/notify/package.json` join `extra-files`.
- `@wwchen/stack` depends on `@wwchen/stack-auth` and `@wwchen/stack-notify` at exactly its own version (`workspace:*` in the repo, which pnpm rewrites to the exact version on publish).
- `release.yml` packs each package with `pnpm pack`, which rewrites `workspace:*` to the exact version, and publishes the tarball with `npm publish <tarball>`, keeping today's npm trusted-publishing path (`npm publish` on the directory would ship a literal `workspace:*`; whether `pnpm publish` supports npm's OIDC exchange is not documented). It checks every package's version against the tag, and publishes notify, then auth, then stack, so the stack never reaches npm depending on a version that is not there. A package whose version is already on npm is skipped, so re-running the workflow by tag finishes a partial publish.
- **Owner step, once:** npm can configure a trusted publisher only on a package that already exists (it has no "pending publisher"), so each new name needs a first publish by hand: the owner publishes a placeholder (`0.0.0`, a README saying the real package follows) of each from their own npm login, then adds the repository's release workflow as its trusted publisher. A trusted-publisher configuration expires unless a publish uses it within two days, so this is done right before merging release N's release PR. `docs/runbook.md` gets the steps. Release N cannot publish until this is done.

### Template and example

`package.json.jinja` lists both new packages at `{{ stack_version }}`, and every template file imports them directly, from release N. `examples/basic` is regenerated from the template each time, and `check-example.mjs` must pass.

### Tests

Each module's tests move with it into its new package (`auth.test.ts`, `better-auth*.test.ts`, `users.test.ts`, `proxy.test.ts`, `rate-limit.test.ts`, `safe-next.test.ts`, `auth-tables-types.test.ts` to auth; `mail.test.ts` to notify). New tests cover the password interface (each `set` outcome, the reset window, other sessions revoked, the separate budget, `refused` identical for the three refusals, `unavailable` without the capability), the boundary test above, a test that every old `@wwchen/stack` path still exports what it did (the safety net), and `stack migrate-suite` tests: a fixture app on the old paths is migrated, typechecks, and is unchanged by a second run.

## Open question

Should an app on `@wwchen/stack` stop installing Better Auth when the re-exports go (N+1)? It would mean `connections`, `next/api` and the CLI take structural types instead of importing `@wwchen/stack-auth`, `@wwchen/stack-auth` becoming an optional peer of the stack, and the auth and mail variables moving out of `stackEnvSchema`'s production-required list into fragments each package exports. Without it, "pick and choose" holds for the new packages but not yet for the stack.

## Left to the builder

- The exact layout of each new package (`src/`, `test/`, build script, `tsconfig.build.json`), following `packages/stack`'s.
- How shared test helpers (`test/helpers`, `test/setup`, the PGlite fixtures) are shared or copied between packages.
- Whether `StackAuth`'s password members are typed as always present (answering `unavailable`) or narrowed by the provider's type, as long as the runtime behaviour above holds.
- Documentation updates (`README.md`, `docs/upgrading.md`'s entry for the new import paths, the `CLAUDE.md` blocks the template ships).
