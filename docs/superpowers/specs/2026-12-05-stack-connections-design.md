# `@wwchen/stack-connections`: connected accounts leave the core

Date: 2026-12-05 · Status: approved · Roadmap: `2026-12-03-suite-roadmap.md`, step 5

## Intent

The suite's rule is that the core knows no optional package. Connected accounts are the last optional part still in it, and every app pays for them whether it connects an account or not: `stack sync` writes the core's `TOKEN_ENCRYPTION_KEY` line into every `.env.example`, the core's "Connected-account tokens are encrypted at rest" rule into every `CLAUDE.md` and `AGENTS.md`, and `stack doctor` runs the core's check that Preview holds its own `TOKEN_ENCRYPTION_KEY`. The core also declares `drizzle-orm` as an optional peer for them alone. So `examples/minimal`, the app of the core, infra and fe alone, still gets a variable, a rule and a check it has no use for.

The owner also wants a new app that connects accounts to start wired: answering yes to a Copier question gives it working start and callback routes, the table and its migration, and a test, as answering yes to sign-in gives it sign-in.

Today the code is `packages/stack/src/connections/` (`crypto.ts`, `env.ts`, `index.ts`, `providers.ts`, `table.ts`, about 390 lines), exported as `@wwchen/stack/connections` and `@wwchen/stack/connections/env`. An app may use it in either of two ways:

- An app may use the whole flow: `createConnections`, `connectionTable`, a `ConnectionProvider` of its own, and start and callback routes it wrote itself, at a callback path of its own already registered with its provider. Its tests may call `encryptToken` and `parseEncryptionKey`. Its env lists `[...fragments, connectionsEnv]`.
- An app may import only `connectionsEnv`, encrypting a token of its own with its own code, in its own stored format, and requiring `TOKEN_ENCRYPTION_KEY` in production through its own `productionRequired`.

The template has no connections code: no app has ever had connections from it.

## Goals

1. `@wwchen/stack-connections` holds the connected accounts' code, env fragment, agent rules, `.env.example` variable and `stack doctor` check.
2. The core holds nothing of connected accounts: no export, peer, block line, variable or doctor check names them or `TOKEN_ENCRYPTION_KEY`, and it imports no `drizzle-orm`. A boundary test proves it.
3. An app of either shape moves to 0.13 with the upgrade, through `copier update` or by hand: the package is added, its imports move, its env takes the generated fragments alone, and every stored token still decrypts.
4. A new app that answers yes to `connections` gets a working flow with no provider yet: `src/lib/connections.ts`, the schema's `connection` table and its migration, the start and callback routes, and an integration test of both.
5. `examples/basic` answers yes, so this repository's CI builds and tests that wiring on every change. `examples/minimal` gets nothing of connected accounts.

## Non-goals

- Changing what the code does or what it exports. Only the paths move; the one addition is the doctor warning for a Production without the key (see "The package"). `TOKEN_ENCRYPTION_KEY` stays optional in the fragment: production-required would also apply on every preview (Vercel runs previews with `NODE_ENV=production`), and an app that wants the key required in production lists it in its own `productionRequired`.
- Any UI in the template: no connect button, list of connections or disconnect action. The README shows them.
- A provider in the package. Each app writes its own `ConnectionProvider`.
- Taking over an app's own code: routes it wrote itself, or token encryption of its own.
- Commands, build steps, a health check, settings or a `stack check` check for the package.
- Rotating `TOKEN_ENCRYPTION_KEY`.

## Anti-goals

- The core importing, depending on or naming connected accounts, `TOKEN_ENCRYPTION_KEY` or `drizzle-orm`.
- A pass-through: `@wwchen/stack/connections` re-exporting the package for a release. The core would depend on a package that depends on db.
- An existing app gaining connections files on `copier update`.
- A stored token that stops decrypting. The `v1:<iv>:<tag>:<ciphertext>` format is unchanged, and its existing test moves with it.
- `@wwchen/stack-db` or `@wwchen/stack-auth` importing the package.

## Approaches

How to move it:

- **A. A clean move (chosen).** All of it goes into the new package in one breaking release; the upgrade adds the package and moves imports, as 0.11's and 0.12's do.
- **B. The old paths passing through to the package until 0.14.** The core would depend on the package, the reverse of the suite's rule; fe's design rejected the same.
- **C. Token encryption apart from the flow**, kept in the core or as its own package, since an app may use only the key. The core would still name `TOKEN_ENCRYPTION_KEY`, or the suite would gain a second npm name for about 50 lines. The key's rules (encrypted at rest, kept forever, Preview's own) apply to an app of either shape alike.
- **D. Folded into `@wwchen/stack-auth`.** One npm name fewer, but every app with sign-in would get the key, the rule and the check, connected accounts or not: the same cost, moved from the core to auth.

What a new app that answers yes gets:

- **Starter files, written once (chosen).** The template scaffolds `src/lib/connections.ts`, the schema's table, the two routes and a test; the app edits them from there.
- **Routes the package owns.** `stack sync` would write `/api/connections/[provider]/start` and `/callback`, as auth owns its route, so a fix would reach every app. Every app with the package would then carry that pair, including an app whose callback path is registered at a path of its own, and the routes' needs differ by app (where a signed-out person goes, what an unknown provider shows).
- **Nothing scaffolded**, the answer adding only the dependency (the "trimmed move" the owner weighed). Cheaper, but a new app starts from the README, and nothing in this repository exercises the wiring.

The owner chose A and starter files.

## The package

`packages/connections`, published as `@wwchen/stack-connections` at the suite's version.

| Export | Holds | The core's path today |
|---|---|---|
| `.` | `createConnections`, `CONNECT_COOKIE`, the `Connection`, `Connections`, `ConnectionsOptions` and `ConnectResult` types, `encryptToken`, `decryptToken`, `parseEncryptionKey`, `TokenKeyError`, the `ConnectionProvider` type, `connectionTable` and `ConnectionTable` | `@wwchen/stack/connections` |
| `./env` | `connectionsEnv` (`TOKEN_ENCRYPTION_KEY`, optional) | `@wwchen/stack/connections/env` |
| `./stack` | the package, for the CLI | none |

- **Peers.** `@wwchen/stack` (`safeNext` from `./http`, the package contracts from the root export, `./vercel` for the doctor check), `@wwchen/stack-db` and `drizzle-orm`, which is required here, not optional. The code does not import db; it is a peer because the tokens live in the app's database and the table's migration reaches the app through db's `stack db:upgrade`. `@wwchen/stack-auth` is not a peer: the code imports nothing from it, `connectionTable` takes the user table as an argument, and an app that only uses the key need not keep auth for it. Signing in is still the flow's precondition: the template asks its question only with sign-in, and the README says a connection belongs to a signed-in user of the app's own auth. The host orders the package after db, and refuses an app that lists it without db, naming the fix, when db is installed (`discover.ts` skips a peer it cannot find on disk; pnpm installs peers, so in practice it is). `zod` is a dependency, for the env fragment, as in auth and db.
- **The `./stack` entry** returns the package's blocks (`CLAUDE.md`, `AGENTS.md`, `.env.example`), its owned file, its doctor checks and its env fragment (`{ from: "@wwchen/stack-connections/env", name: "connectionsEnv" }`). It has no commands, build steps, checks, health check, tracing or settings. Every `stack` command loads it, so at load it imports nothing but the core's contracts: `@wwchen/stack/vercel` loads only when `stack doctor` runs the checks.
- **The doctor checks** are two warnings, both on `TOKEN_ENCRYPTION_KEY`:
  - `previewOwnSecretsCheck(["TOKEN_ENCRYPTION_KEY"])`, as auth's is for its secrets: one variable serves Production and Preview.
  - The package's own check that Production has the key: no variable named `TOKEN_ENCRYPTION_KEY` targets Production, so the first connect in production fails (`encryptionKey` is checked on first use, not when the app starts). Its message says how to make one (`openssl rand -base64 32`) and that the key is kept forever. When `truncated` says the API had more pages than were read, the check stays silent rather than warn about a key that may be on a later page. This is the release's one addition of behaviour: the key stays optional in the fragment, so previews and apps that never connect in production still start without it, and only an app that lists the package sees the warning.

## What leaves the core

- `src/connections/` and its tests (`connections.test.ts`, the `connectionsEnv` cases of `env.test.ts`, the `TOKEN_ENCRYPTION_KEY` case of `doctor.test.ts`, and the files only they read: `test/fixtures/schema.ts`, `drizzle.config.ts`, `drizzle/` and `test/helpers/database.ts`) go to the package.
- The exports `./connections` and `./connections/env` are removed. This is the release's breaking change.
- `drizzle-orm` leaves the core's peers and `peerDependenciesMeta`; `drizzle-orm`, `drizzle-kit` and `@electric-sql/pglite` leave its dev dependencies when nothing else uses them.
- The core's tests that pin what leaves: `toolchain.test.ts`'s peer list and its optional-`drizzle-orm` case, `boundary.test.ts`'s exception for `connections/`, and `litmus.test.ts`'s `TOKEN_ENCRYPTION_KEY` entries.
- `PREVIEW_OWN_SECRETS` in `src/cli/builtin.ts` keeps `CRON_SECRET` alone.
- The core's `.env.example` block drops `TOKEN_ENCRYPTION_KEY`. Its `CLAUDE.md` and `AGENTS.md` blocks drop Security rule 4, and the rules after it are renumbered.
- The core's README drops the two exports, the "Connected accounts" section, the optional peer (its line 5 and the peers section) and `TOKEN_ENCRYPTION_KEY` from its doctor paragraph. `packages/db/README.md`, which calls the key the core's, names the package.
- Tests that use `connectionsEnv` only as an example fragment (`env.test.ts`'s fragment list) take a fragment of their own.

## `@wwchen/stack-db`'s fixture

`packages/db/test/fixtures/schema.ts` imports `connectionTable` today. The package will peer on db, so db's tests cannot import it. The fixture defines the same table itself (same columns, constraints and foreign key), so `fixtures/drizzle/0001_connection.sql` and every test over it stay as they are. The copy only feeds db's tests of migrations; it is not what guards the package's table (see "The table").

## Blocks and owned file

- **`CLAUDE.md` block**: a `## Connected accounts` section. A signed-in person connects an account at another service so the app works on their behalf; a connection never signs anyone in and never creates a user. Tokens are encrypted at rest (AES-256-GCM) under `TOKEN_ENCRYPTION_KEY`, and a token, a code or a decrypted value is never logged. The key is kept forever: a new one makes every stored token unreadable. A preview holds its own key, never production's. The callback redirects with a short result code, never free text from the URL. It refers to where the wiring lives generically: the app's connections module and connect routes, which in a new app are `src/lib/connections.ts` and `src/app/api/connections/`.
- **`AGENTS.md` block**: the same rules, in the `AGENTS.md` blocks' shorter style.
- **`.env.example` block**: `TOKEN_ENCRYPTION_KEY`, with today's comment.
- **Owned file `.claude/rules/stack-connections.md`**, with no `paths`, so it loads in every app with the package whatever its layout: how to write a `ConnectionProvider` (its errors never carry the token, the code or a URL holding either), that `disconnect` forgets the token and revoking is the person's to do at the provider, and that one account at a provider belongs to one person here. Its front matter names the package as its owner, as db's and fe's rules files do.

`stack sync` appends the package's block after the file's last block in an existing app; in a new app it sits in the host's order, which puts a package after its peers and otherwise sorts by name: after db's and auth's.

## The table

`connectionTable` is a package table under `2026-12-03-schema-changes-design.md`: it changes only additively from here on, a release that changes it says so under "Database", and the change reaches an app through `stack db:upgrade`. This release changes nothing in it, so no app's upgrade carries SQL. What holds it to additive changes is the package's own test, as auth's `template-migrations.test.ts` holds auth's tables: the package keeps the moved fixture history (`drizzle/0001_connection.sql` and its snapshot) and tests that the current `connectionTable` generates nothing against it, and that the history passes `contractStatements`. Neither the template's history (which lacks the table) nor `examples/basic` (which generates its migration fresh) would catch a destructive change.

A new app's `connection` migration is not in the template's committed `drizzle/`. That history is shared by every app with sign-in, and drizzle-kit's snapshots are cumulative: an optional table in it would sit in every later snapshot, and an app without the table would see a pending drop at the next stack table change. Instead, the `stack db:upgrade` task Copier already runs on `copier copy` generates it (`stack_<version>`), into the app's own history, after the template's. `examples/basic` is rendered with Copier's tasks skipped, so wherever the examples are rendered and synced, `pnpm --dir examples/basic exec stack db:upgrade` runs before its `stack sync`, as Copier's task does: in the root `package.json`'s `example` chain, in both of `ci.yml`'s jobs that render (`check` and `postgres`), and in `release.yml`. `workflows.test.ts` pins those command chains and changes with them.

An app that adds the package later exports the table from its schema and generates the migration (`stack db:upgrade`, or `pnpm db:generate add_connections`); the package's README says so.

## The template

- `copier.yml` asks `connections` after `google_sign_in`: "Let signed-in people connect their accounts at other services (OAuth), so the app works on their behalf (@wwchen/stack-connections; src/lib/connections.ts, the connect routes, the connection table; needs TOKEN_ENCRYPTION_KEY)". It is asked only with `sign_in`, defaults to no, and its validator refuses `--data` with `connections` and without `sign_in`. The comment that says the defaults are every package gains its exception and the reason: no app made before the question had connected accounts from the template, and an existing app's `copier update` must not gain their files.
- With `connections`, the template renders (each new path carries `{% if connections %}` in its name, as the cron route does):
  - `package.json.jinja`: `@wwchen/stack-connections` at the stack's version.
  - `src/{% if database %}db{% endif %}/schema.ts.jinja`: `export const connection = connectionTable(appUser);` under sign-in's tables.
  - `src/lib/connections.ts`: exports `providers` (an empty list), `connectionsFor(overrides?)` and `connections = connectionsFor()`. The factory calls `createConnections` with the app's `db`, the `connection` table, `providers`, `BETTER_AUTH_SECRET` as the state's `secret`, `TOKEN_ENCRYPTION_KEY` as `encryptionKey` and `APP_URL` as `baseURL`, each of `providers`, `db` and `encryptionKey` replaceable by `overrides`. Its comment points at the README's provider example. The factory is the test's seam: the env is parsed when `@/lib/env` loads, and the generated fragments give `TOKEN_ENCRYPTION_KEY` no test value, so the test cannot set the key through the environment.
  - `src/app/api/connections/[provider]/start/route.ts`: a signed-out person goes to sign-in and comes back here (`safeNext` on `next`); a signed-in one gets `connections.start(...)`.
  - `src/app/api/connections/[provider]/callback/route.ts`: `connections.callback(request, session?.user.id ?? null)`.
  - `tests/integration/connections.test.ts`: against the app's test database. It mocks `@/lib/connections` so `connections` is `connectionsFor({ providers: [fakeProvider], db: testDb, encryptionKey })`, over a database from `@wwchen/stack-db/testing`'s `startTestDatabase` (as `user-create.test.ts` does) and a key of its own; the fragment stays without a test value. Start sends a signed-out person to sign-in; start then callback stores the token encrypted and lands on `next` with `result=connected`; an unknown provider answers 404.
- `src/lib/connections.ts` and the two route files go in `_skip_if_exists`; `tests/**` is there already.
- `scripts/render-example.mjs` gives `examples/basic` `connections: true`.

## Upgrading to 0.13

The upgrade's release step (`packages/upgrade/src/release-0-13/`), for an app on 0.12, or on 0.11, 0.10 or 0.9 after the steps before it:

- adds `@wwchen/stack-connections` at the stack's version when the app comes from before the move and uses connected accounts: a TypeScript source other than `stack.config.ts` refers to `@wwchen/stack/connections` or a subpath (in the files as they were before any edit), or 0.10's env edit lists `connectionsEnv` for it in this run (an app on 0.9 that names `TOKEN_ENCRYPTION_KEY`, by 0.10's `usesConnections`). Naming the variable alone does not count on an app already on 0.10 or later: 0.13's step also runs in every later release's upgrade, and an app that has since dropped the package but keeps a `TOKEN_ENCRYPTION_KEY` of its own must not get it back. A `.env.example` or other non-TypeScript file that names the key never counts;
- moves imports with `movePaths`, each by its exact specifier, in the suite group of edits beside 0.11's and 0.12's moves: `@wwchen/stack/connections` → `@wwchen/stack-connections`, `@wwchen/stack/connections/env` → `@wwchen/stack-connections/env`. A string that names an old path outside an import is pointed out, as the other moves do;
- in each `defineEnv` call, takes `connectionsEnv` out of the fragments, now that the generated `fragments` carries it: `[...fragments, connectionsEnv]` becomes `fragments`, and a list with fragments of the app's own keeps those. The `connectionsEnv` import goes when nothing else in the file uses it. A list it cannot read is a line to do by hand, and the line says why it matters: with `connectionsEnv` both in the generated `fragments` and listed again, `defineEnv` throws "TOKEN_ENCRYPTION_KEY is defined twice" when the app starts;
- refuses, before changing any file, an app the rule above adds the package to that neither lists `@wwchen/stack-db` nor gets it from 0.11's step (`needsDb`): adding the package there would make the host refuse every `stack` command, Copier's tasks included. It prints what to do first (add `@wwchen/stack-db`, or drop the connected-accounts code) and changes nothing; once that is done, the upgrade runs again;
- leaves an app's own `productionRequired: ["TOKEN_ENCRYPTION_KEY"]` alone: `defineEnv` accepts a requirement on a fragment's variable.

An app on 0.9 or 0.10 ends with no import of the old paths. The suite group runs before the release group in `editFile`, so a move there would miss what 0.10's env edit writes. Instead 0.10's `FRAGMENTS.connections.from` becomes the package's `/env`, as 0.11 repointed `FRAGMENTS.db`; `CONNECTIONS_NAMES` and `usesConnections` still detect the old paths, which is what an app on 0.9 or 0.10 has. 0.11's env step, its by-hand line and its section of `docs/upgrading.md` stop telling the app to keep `connectionsEnv` after `fragments`: they say "followed by any fragment of the app's own", and 0.13's edit takes `connectionsEnv` out in the same run. The upgrade's tests that assert the old shape (`release.test.ts`, `release-0-11.test.ts`) change with them.

`stack.files.json` gains nothing from the upgrade: `.claude/rules/stack-connections.md` is a new path, which the update's own `stack sync` writes and records.

Nothing goes into pnpm's release-age hold by hand: no package the workflow installs before the upgrade needs `@wwchen/stack-connections`, and the upgrade's own install finds it exempt by the `"@wwchen/*"` pattern 0.11's step writes where the app sets a `minimumReleaseAge`. `docs/upgrading.md`'s 0.13 section says so, as 0.12's does.

Anything it cannot rewrite it prints as `<file>:<line>: <what to do>`. It changes nothing on an app already moved. An app that adopted the stack later runs `pnpm dlx @wwchen/stack-upgrade@0.13.0`, then `stack sync`. `docs/upgrading.md` and the upgrade's README describe the step.

The app shapes the fixtures cover: an app that uses the whole flow (the package's `createConnections`, `connectionTable`, its own provider, its own routes at a callback path of its own, `encryptToken` in a test, and `[...fragments, connectionsEnv]`); and an app that imports only `connectionsEnv`, encrypts a token with its own code, and lists `TOKEN_ENCRYPTION_KEY` in its own `productionRequired`.

## Release

- `@wwchen/stack-connections` is a new npm name. Before the release, the owner publishes a placeholder and sets up its trusted publisher (`docs/runbook.md`, §8, "A new package in the release"); the loop there gains `stack-connections`.
- The release workflow publishes it after the packages it peers on: `notify stack fe db auth connections infra upgrade`, in both of its loops. release-please bumps `packages/connections/package.json` with the rest (`release-please-config.json`'s `extra-files`).
- 0.13 releases after 0.12; an app on 0.11 runs 0.12's step and 0.13's in one upgrade.
- The PR title is `feat!: …`: 0.13.0.
- `renovate.json` and `pnpm-workspace.yaml` name the suite by pattern, so neither changes.
- Every doc that names a moved path or the package list says the new one: the root README, the core's README, the package's README (the wiring from the core's README, the starter files, adding the package later), `docs/runbook.md` (§3's note and doctor table on `TOKEN_ENCRYPTION_KEY` name the package; §4's package list; §8's list, order and loop), `docs/upgrading.md`, and `release.yml`'s comments that list the packages (with `workflows.test.ts`'s list).

## Testing

- The core's boundary test: its `package.json` declares no `drizzle-orm`; `src/` imports none; `src/`, `blocks/`, `files/`, `configs/` and the README name no `TOKEN_ENCRYPTION_KEY`, `connectionTable`, `createConnections` or connected-account rule.
- The package: the moved tests (the crypto, with the stored-`v1` case; the flow); the table's history test (generates nothing new, passes `contractStatements`); its `./stack` entry's blocks and file load; the entry imports no `drizzle-orm` and no `@wwchen/stack/vercel` at load; the doctor checks warn on one `TOKEN_ENCRYPTION_KEY` for Production and Preview and pass two, warn when no variable targets Production, and stay silent on a truncated list that lacks it.
- db: its fixture's own table generates the same SQL as `fixtures/drizzle/0001_connection.sql`.
- The host: an app that lists the package without db is refused with the fix; one without auth is not.
- The litmus: `examples/minimal`'s `.env.example`, `CLAUDE.md`, `AGENTS.md` and `stack.files.json` name nothing of connected accounts.
- `examples/basic`: it lists the package and has the starter files; its `drizzle/` has the generated `connection` migration, and `stack check` passes; its `connections.test.ts` passes, on PGlite and on CI's Postgres job.
- The template's migration-history test is unchanged and still passes: the committed history gains nothing.
- Copier (`copier-tasks.test.ts`): a new app with `connections` gets the starter files, the dependency and the schema export, and its copy task generates the `connection` migration; `--data connections=true` without `sign_in` is refused; `copier update --defaults` of an app with sign-in made before the question gains no connections file and no change to its schema.
- The upgrade: 0.12 fixtures of each app shape in, 0.13 out; 0.11 fixtures through both steps; a 0.9 app that names `TOKEN_ENCRYPTION_KEY`; a second run changes nothing; an already-moved app hears nothing; an app that uses connected accounts without db is refused with every file unchanged; an app on 0.13 that lists no package but names `TOKEN_ENCRYPTION_KEY` in its own code gets nothing added; a list the env edit cannot read prints the by-hand line.
- An app's upgrade PR is the last check, after the release: its tests pass, and an app that uses the whole flow connects an account on its preview.

## Risks

- A fourth breaking release in a row. An app still on 0.11 or earlier takes 0.12's step and 0.13's in one run.
- An app that encrypts its own token takes a package whose flow it does not use. It gains the package's blocks and doctor checks, which apply to it, and needs the package's peers, db and `drizzle-orm`: the upgrade refuses one without db, naming the fix.
- An app that adds the package by hand and forgets the table's export has a flow that fails at its first connect. The README says what to add; nothing checks it.
- `.copier-answers.yml` of an existing app with routes of its own records `connections: false` after its update (`--defaults` answers the new question with its default). Every later `copier update` renders with that answer, so the starter files never reach it, which is what it wants: its own routes stay its own. Answering yes there later would write the starter files beside its own and a second `connection` export into its schema; nothing guards against it but the answer.

## Left to the builder

- The wording of the blocks, the rules file and the READMEs, within what is fixed above.
- The starter routes' and test's code, and how the test signs a person in.
- The boundary test's matchers.
- Whether the `./stack` entry takes `packageBlocks` from the core, as db's and auth's do.
