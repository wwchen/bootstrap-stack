# `@wwchen/stack-connections`: connected accounts leave the core

Date: 2026-12-05 · Status: proposed · Roadmap: `2026-12-03-suite-roadmap.md`, step 5

## Intent

The suite's rule is that the core knows no optional package. Connected accounts are the last optional part still in it, and every app pays for them whether it connects an account or not: `stack sync` writes the core's `TOKEN_ENCRYPTION_KEY` line into every `.env.example`, the core's "Connected-account tokens are encrypted at rest" rule into every `CLAUDE.md` and `AGENTS.md`, and `stack doctor` runs the core's check that Preview holds its own `TOKEN_ENCRYPTION_KEY`. The core also declares `drizzle-orm` as an optional peer for them alone. So `examples/minimal`, the app of the core, infra and fe alone, still gets a variable, a rule and a check it has no use for.

The owner also wants a new app that connects accounts to start wired: answering yes to a Copier question gives it working start and callback routes, the table and its migration, and a test, as answering yes to sign-in gives it sign-in.

Today the code is `packages/stack/src/connections/` (`crypto.ts`, `env.ts`, `index.ts`, `providers.ts`, `table.ts`, about 390 lines), exported as `@wwchen/stack/connections` and `@wwchen/stack/connections/env`. Two apps use it, differently:

- One uses the whole flow: `createConnections`, `connectionTable`, a `ConnectionProvider` of its own, and start and callback routes it wrote itself, at a callback path already registered with its provider. Its tests call `encryptToken` and `parseEncryptionKey`. Its env lists `[...fragments, connectionsEnv]`.
- The other imports only `connectionsEnv`. It encrypts a token of its own with its own code, in a different stored format, and requires `TOKEN_ENCRYPTION_KEY` in production through its own `productionRequired`.

The template has no connections code: no app has ever had connections from it.

## Goals

1. `@wwchen/stack-connections` holds the connected accounts' code, env fragment, agent rules, `.env.example` variable and `stack doctor` check.
2. The core holds nothing of connected accounts: no export, peer, block line, variable or doctor check names them or `TOKEN_ENCRYPTION_KEY`, and it imports no `drizzle-orm`. A boundary test proves it.
3. Both existing apps move to 0.13 with the upgrade, through `copier update` or by hand: the package is added, their imports move, their env takes the generated fragments alone, and every stored token still decrypts.
4. A new app that answers yes to `connections` gets a working flow with no provider yet: `src/lib/connections.ts`, the schema's `connection` table and its migration, the start and callback routes, and an integration test of both.
5. `examples/basic` answers yes, so this repository's CI builds and tests that wiring on every change. `examples/minimal` gets nothing of connected accounts.

## Non-goals

- Changing what the code does or what it exports. Only the paths move. `TOKEN_ENCRYPTION_KEY` stays optional in the fragment: production-required would also apply on every preview (Vercel runs previews with `NODE_ENV=production`), and no app is known to need that.
- Any UI in the template: no connect button, list of connections or disconnect action. The README shows them.
- A provider in the package. Each app writes its own `ConnectionProvider`.
- Taking over either existing app's own code: the custom routes of the one, the token encryption of the other.
- Commands, build steps, a health check, settings or a `stack check` check for the package.
- Rotating `TOKEN_ENCRYPTION_KEY`.

## Anti-goals

- The core importing, depending on or naming connected accounts, `TOKEN_ENCRYPTION_KEY` or `drizzle-orm`.
- A pass-through: `@wwchen/stack/connections` re-exporting the package for a release. The core would depend on a package that depends on auth and db.
- An existing app gaining connections files on `copier update`.
- A stored token that stops decrypting. The `v1:<iv>:<tag>:<ciphertext>` format is unchanged, and its existing test moves with it.
- `@wwchen/stack-db` or `@wwchen/stack-auth` importing the package.

## Approaches

How to move it:

- **A. A clean move (chosen).** All of it goes into the new package in one breaking release; the upgrade adds the package and moves imports, as 0.11's and 0.12's do.
- **B. The old paths passing through to the package until 0.14.** The core would depend on the package, the reverse of the suite's rule; fe's design rejected the same.
- **C. Token encryption apart from the flow**, kept in the core or as its own package, since one app uses only the key. The core would still name `TOKEN_ENCRYPTION_KEY`, or the suite would gain a second npm name for about 50 lines. The key's rules (encrypted at rest, kept forever, Preview's own) apply to both apps alike.
- **D. Folded into `@wwchen/stack-auth`.** One npm name fewer, but every app with sign-in would get the key, the rule and the check, connected accounts or not: the same cost, moved from the core to auth.

What a new app that answers yes gets:

- **Starter files, written once (chosen).** The template scaffolds `src/lib/connections.ts`, the schema's table, the two routes and a test; the app edits them from there.
- **Routes the package owns.** `stack sync` would write `/api/connections/[provider]/start` and `/callback`, as auth owns its route, so a fix would reach every app. Every app with the package would then carry that pair, including the app whose callback path is registered elsewhere, and the routes' needs differ by app (where a signed-out person goes, what an unknown provider shows).
- **Nothing scaffolded**, the answer adding only the dependency (the "trimmed move" the owner weighed). Cheaper, but a new app starts from the README, and nothing in this repository exercises the wiring.

The owner chose A and starter files.

## The package

`packages/connections`, published as `@wwchen/stack-connections` at the suite's version.

| Export | Holds | The core's path today |
|---|---|---|
| `.` | `createConnections`, `CONNECT_COOKIE`, the `Connection`, `Connections`, `ConnectionsOptions` and `ConnectResult` types, `encryptToken`, `decryptToken`, `parseEncryptionKey`, `TokenKeyError`, the `ConnectionProvider` type, `connectionTable` and `ConnectionTable` | `@wwchen/stack/connections` |
| `./env` | `connectionsEnv` (`TOKEN_ENCRYPTION_KEY`, optional) | `@wwchen/stack/connections/env` |
| `./stack` | the package, for the CLI | none |

- **Peers.** `@wwchen/stack` (`safeNext` from `./http`, the `./stack` contracts, `./vercel` for the doctor check), `@wwchen/stack-auth`, `@wwchen/stack-db` and `drizzle-orm`, which is required here, not optional. The code imports neither auth nor db; they are peers because the table references auth's user table, the tokens live in the app's database, and the starter files use the app's auth and database. The host then refuses an app that lists the package without them, naming the fix, and orders the package after both. `zod` is a dependency, for the env fragment, as in auth and db.
- **The `./stack` entry** returns the package's blocks (`CLAUDE.md`, `AGENTS.md`, `.env.example`), its owned file, its doctor check and its env fragment (`{ from: "@wwchen/stack-connections/env", name: "connectionsEnv" }`). It has no commands, build steps, checks, health check, tracing or settings. Every `stack` command loads it, so at load it imports nothing but the core's contracts: `@wwchen/stack/vercel` loads only when `stack doctor` runs the check.
- **The doctor check** is `previewOwnSecretsCheck(["TOKEN_ENCRYPTION_KEY"])`, as auth's is for its secrets: a warning when one variable serves Production and Preview.

## What leaves the core

- `src/connections/` and its tests (`connections.test.ts`, the `connectionsEnv` cases of `env.test.ts`, the `TOKEN_ENCRYPTION_KEY` case of `doctor.test.ts`, and the fixtures only they read: `test/fixtures/schema.ts`, `drizzle.config.ts` and `drizzle/`) go to the package.
- The exports `./connections` and `./connections/env` are removed. This is the release's breaking change.
- `drizzle-orm` leaves the core's peers and `peerDependenciesMeta`, and its dev dependencies when nothing else uses it.
- `PREVIEW_OWN_SECRETS` in `src/cli/builtin.ts` keeps `CRON_SECRET` alone.
- The core's `.env.example` block drops `TOKEN_ENCRYPTION_KEY`. Its `CLAUDE.md` and `AGENTS.md` blocks drop Security rule 4, and the rules after it are renumbered.
- The core's README drops the two exports, the "Connected accounts" section, the optional peer and `TOKEN_ENCRYPTION_KEY` from its doctor paragraph.
- Tests that use `connectionsEnv` only as an example fragment (`env.test.ts`'s fragment list) take a fragment of their own.

## `@wwchen/stack-db`'s fixture

`packages/db/test/fixtures/schema.ts` imports `connectionTable` today. The package will peer on db, so db's tests cannot import it. The fixture defines the same table itself (same columns, constraints and foreign key), so `fixtures/drizzle/0001_connection.sql` and every test over it stay as they are.

## Blocks and owned file

- **`CLAUDE.md` block**: a `## Connected accounts` section. A signed-in person connects an account at another service so the app works on their behalf; a connection never signs anyone in and never creates a user. Tokens are encrypted at rest (AES-256-GCM) under `TOKEN_ENCRYPTION_KEY`, and a token, a code or a decrypted value is never logged. The key is kept forever: a new one makes every stored token unreadable. A preview holds its own key, never production's. The callback redirects with a short result code, never free text from the URL. It names `src/lib/connections.ts` and the two routes as where the app's wiring lives.
- **`AGENTS.md` block**: the same rules, in the `AGENTS.md` blocks' shorter style.
- **`.env.example` block**: `TOKEN_ENCRYPTION_KEY`, with today's comment.
- **Owned file `.claude/rules/stack-connections.md`**, with paths `src/lib/connections.ts` and `src/app/api/connections/**`: how to write a `ConnectionProvider` (its errors never carry the token, the code or a URL holding either), that `disconnect` forgets the token and revoking is the person's to do at the provider, and that one account at a provider belongs to one person here. Its front matter names the package as its owner, as db's and fe's rules files do.

`stack sync` appends the package's block after the file's last block in an existing app; in a new app it sits in package order, after auth's.

## The table

`connectionTable` is a package table under `2026-12-03-schema-changes-design.md`: it changes only additively from here on, a release that changes it says so under "Database", and the change reaches an app through `stack db:upgrade`. This release changes nothing in it, so no app's upgrade carries SQL.

A new app's `connection` migration is not in the template's committed `drizzle/`. That history is shared by every app with sign-in, and drizzle-kit's snapshots are cumulative: an optional table in it would sit in every later snapshot, and an app without the table would see a pending drop at the next stack table change. Instead, the `stack db:upgrade` task Copier already runs on `copier copy` generates it (`stack_<version>`), into the app's own history, after the template's. `examples/basic` is rendered with Copier's tasks skipped, so wherever the examples are rendered and synced (the `example` script, `ci.yml`, `release.yml`), `examples/basic` runs `stack db:upgrade` before `stack sync`, as Copier's task does.

An app that adds the package later exports the table from its schema and generates the migration (`stack db:upgrade`, or `pnpm db:generate add_connections`); the package's README says so.

## The template

- `copier.yml` asks `connections` after `google_sign_in`: "Let signed-in people connect their accounts at other services (OAuth), so the app works on their behalf (@wwchen/stack-connections; src/lib/connections.ts, the connect routes, the connection table; needs TOKEN_ENCRYPTION_KEY)". It is asked only with `sign_in`, defaults to no, and its validator refuses `--data` with `connections` and without `sign_in`. The comment that says the defaults are every package gains its exception and the reason: no app made before the question had connected accounts from the template, and an existing app's `copier update` must not gain their files.
- With `connections`, the template renders:
  - `package.json.jinja`: `@wwchen/stack-connections` at the stack's version.
  - `src/db/schema.ts.jinja`: `export const connection = connectionTable(appUser);` under sign-in's tables.
  - `src/lib/connections.ts`: `createConnections` over the app's `db`, the `connection` table and an empty providers list, with `BETTER_AUTH_SECRET` signing the state, `TOKEN_ENCRYPTION_KEY` and `APP_URL`. Its comment points at the README's provider example.
  - `src/app/api/connections/[provider]/start/route.ts`: a signed-out person goes to sign-in and comes back here (`safeNext` on `next`); a signed-in one gets `connections.start(...)`.
  - `src/app/api/connections/[provider]/callback/route.ts`: `connections.callback(request, session?.user.id ?? null)`.
  - `tests/integration/connections.test.ts`: against the app's test database, with a fake provider: start sends a signed-out person to sign-in; start then callback stores the token encrypted and lands on `next` with `result=connected`; an unknown provider answers 404.
- The three app files and the routes' folder go in `_skip_if_exists`; `tests/**` is there already.
- `scripts/render-example.mjs` gives `examples/basic` `connections: true`.

## Upgrading to 0.13

The upgrade's release step (`packages/upgrade/src/release-0-13/`), for an app on 0.12, or on 0.11, 0.10 or 0.9 after the steps before it:

- adds `@wwchen/stack-connections` at the stack's version when the app uses connected accounts: any file refers to `@wwchen/stack/connections` or a subpath, or names `TOKEN_ENCRYPTION_KEY`, which the core's env defined before 0.10 (0.10's `usesConnections`, computed from the files as they were before any edit);
- moves imports with `movePaths`, each by its exact specifier: `@wwchen/stack/connections` → `@wwchen/stack-connections`, `@wwchen/stack/connections/env` → `@wwchen/stack-connections/env`. A string that names an old path outside an import is pointed out, as the other moves do;
- in each `defineEnv` call, takes `connectionsEnv` out of the fragments, now that the generated `fragments` carries it: `[...fragments, connectionsEnv]` becomes `fragments`, and a list with fragments of the app's own keeps those. The `connectionsEnv` import goes when nothing else in the file uses it. A list it cannot read is a line to do by hand;
- leaves an app's own `productionRequired: ["TOKEN_ENCRYPTION_KEY"]` alone: `defineEnv` accepts a requirement on a fragment's variable.

An app on 0.9 or 0.10 ends with no import of the old paths: the earlier steps' env edits, which write `connectionsEnv` from the core's path, write the package's instead, or this step moves what they wrote; the builder picks which.

`stack.files.json` gains nothing from the upgrade: `.claude/rules/stack-connections.md` is a new path, which the update's own `stack sync` writes and records.

Anything it cannot rewrite it prints as `<file>:<line>: <what to do>`. It changes nothing on an app already moved. An app that adopted the stack later runs `pnpm dlx @wwchen/stack-upgrade@0.13.0`, then `stack sync`. `docs/upgrading.md` and the upgrade's README describe the step.

The two app shapes, for the fixtures: an app that uses the whole flow (the package's `createConnections`, `connectionTable`, its own provider, its own routes at a callback path of its own, `encryptToken` in a test, and `[...fragments, connectionsEnv]`); and an app that imports only `connectionsEnv`, encrypts a token with its own code, and lists `TOKEN_ENCRYPTION_KEY` in its own `productionRequired`.

## Release

- `@wwchen/stack-connections` is a new npm name. Before the release, the owner publishes a placeholder and sets up its trusted publisher (`docs/runbook.md`, §8, "A new package in the release"); the loop there gains `stack-connections`.
- The release workflow publishes it after the packages it peers on: `notify stack fe db auth connections infra upgrade`, in both of its loops. release-please bumps `packages/connections/package.json` with the rest (`release-please-config.json`'s `extra-files`).
- 0.13 releases after 0.12, which is not on npm yet; an app on 0.11 runs 0.12's step and 0.13's in one upgrade.
- The PR title is `feat!: …`: 0.13.0.
- `renovate.json` and `pnpm-workspace.yaml` name the suite by pattern, so neither changes.
- Every doc that names a moved path or the package list says the new one: the root README, the core's README, the package's README (the wiring from the core's README, the starter files, adding the package later), `docs/runbook.md` (§3's note on `TOKEN_ENCRYPTION_KEY` names the package; §8's list, order and loop) and `docs/upgrading.md`.

## Testing

- The core's boundary test: its `package.json` declares no `drizzle-orm`; `src/` imports none; `src/`, `blocks/`, `files/`, `configs/` and the README name no `TOKEN_ENCRYPTION_KEY`, `connectionTable`, `createConnections` or connected-account rule.
- The package: the moved tests (the crypto, with the stored-`v1` case; the flow); its `./stack` entry's blocks and file load; the entry imports no `drizzle-orm` and no `@wwchen/stack/vercel` at load; the doctor check warns on one `TOKEN_ENCRYPTION_KEY` for Production and Preview and passes two.
- db: its fixture's own table generates the same SQL as `fixtures/drizzle/0001_connection.sql`.
- The host: an app that lists the package without auth, or without db, is refused with the fix.
- The litmus: `examples/minimal`'s `.env.example`, `CLAUDE.md`, `AGENTS.md` and `stack.files.json` name nothing of connected accounts.
- `examples/basic`: it lists the package and has the starter files; its `drizzle/` has the generated `connection` migration, and `stack check` passes; its `connections.test.ts` passes, on PGlite and on CI's Postgres job.
- The template's migration-history test is unchanged and still passes: the committed history gains nothing.
- The upgrade: 0.12 fixtures of both app shapes in, 0.13 out; 0.11 fixtures through both steps; a 0.9 app that names `TOKEN_ENCRYPTION_KEY`; a second run changes nothing; an already-moved app hears nothing.
- Each app's upgrade PR is the last check, after the release: its tests pass, and the app that uses the whole flow connects an account on its preview.

## Risks

- A fourth breaking release in a row, landing on apps that have not taken 0.12 yet. The upgrade carries them across both in one run.
- The app that encrypts its own token takes a package whose flow it does not use. It gains the package's blocks and doctor check, which apply to it, and needs nothing it lacks: it has auth, db and `drizzle-orm`.
- An app that adds the package by hand and forgets the table's export has a flow that fails at its first connect. The README says what to add; nothing checks it.
- `.copier-answers.yml` of the app that uses the whole flow records `connections: false` after its update. Copier's answers are read only when an app is created.

## Left to the builder

- The wording of the blocks, the rules file and the READMEs, within what is fixed above.
- The starter routes' and test's code, and how the test signs a person in.
- Whether the earlier steps' env edits write the package's path or this step moves theirs.
- The boundary test's matchers.
- Whether the `./stack` entry takes `packageBlocks` from the core, as db's and auth's do.
