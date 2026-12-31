# Upgrading an app

A stack release (`vX.Y.Z`) moves four things together: the `@wwchen/stack` package with the suite's other packages, the exact versions of their peers (`next`, `react`, `react-dom`, `drizzle-orm`, the lew-ds packages, Tailwind and Storybook), the shared CI workflow (`app-ci.yml@vX.Y.Z`) and the Copier template's files. CI runs `stack check` and the template's tests against the packages, so an app takes all four in **one PR per release**, opened by its `copier-update` workflow.

1. **Let `copier-update` open the PR.** Weekly (Monday 06:00 UTC), or now from the Actions tab (`workflow_dispatch`, optionally with a `version`), it moves the app to the latest release:
   - sets `@wwchen/stack` in `package.json` to the exact version, with the suite's other packages the app has (`@wwchen/stack-auth`, `@wwchen/stack-db`, `@wwchen/stack-fe`, `@wwchen/stack-infra`, `@wwchen/stack-notify`), and the stack's peers to the exact versions that release names;
   - points `.github/workflows/ci.yml` at `app-ci.yml@vX.Y.Z`;
   - runs `pnpm install`, then `copier update --vcs-ref vX.Y.Z`, whose tasks run, in order, `pnpm install`, the release's upgrade (`pnpm dlx @wwchen/stack-upgrade@X.Y.Z`, below), `stack db:upgrade` (below) and `stack sync`; then the workflow runs `stack sync` again;
   - commits and opens `stack/vX.Y.Z`, listing in its description every line the upgrade left to change by hand (except a PR that 0.9's workflow opens, which is the 0.10 PR or, for an app that takes 0.11 straight from 0.9, the 0.11 PR: its lines are on the workflow run's page; see [the lines it leaves to change by hand](#the-lines-it-leaves-to-change-by-hand)).
2. **Review and merge it** once CI is green. Read the release notes and the lines the upgrade left for anything to do by hand. Copier changes stack-owned files; scaffold-once files (including `vercel.json`, `src/lib/*.ts`, `src/app/globals.css`, `package.json` beyond the versions above) it never does, and what a release needs changed in them is the upgrade's to edit (below). If Copier could not merge a change it leaves `.rej` files or conflict markers: the PR is opened as a **draft**, the workflow run fails and lists the files. Resolve them on the branch, then mark it ready. A later run never overwrites your commits: while the branch holds any commit it did not make, it leaves the branch alone and says so on the PR (delete the branch to have it rebuilt).

**Releasing the stack:** a release that drops or contracts something an earlier release stopped using sets `"stack": { "requiresDeployed": "X.Y.Z" }` in `packages/stack/package.json`, naming the release that must already be deployed. An app's `copier-update` reads it from the release it is about to take; when the app's `@wwchen/stack` is older than `X.Y.Z`, it takes `X.Y.Z` instead and says so on the PR, and the later release follows on the next run. An app already on `X.Y.Z` or newer, or on a version that is not a plain `X.Y.Z`, is not stopped. The workflow an app runs is the copy from its previous upgrade, so the field only works once the release that adds it is out before any release that sets it.

Renovate does not touch `@wwchen/stack`, the suite's other packages, its peers, or the stack-owned workflows (`ci.yml`, `copier-update.yml`, action SHAs included): only this PR moves them, so the package, the workflow and the template are never on different versions. Renovate keeps the app's other dependencies.

If a release adds an environment variable, it appears in the `.env.example` block: set it in Vercel (Production, and Preview with a preview-only value) before deploying.

`stack sync` writes the packages' `.gitignore` blocks into `.vercelignore` too, adding the file to an app that has none. Vercel leaves out what it names from a build from Git as well as from `vercel deploy`, so an app that commits a file the blocks cover and needs it in its build (a `dist` folder it vendors, an `.env.production`) puts it back below the blocks before merging: a file with one line, `!.env.production`, and a directory with two, `!vendor/dist` and `!vendor/dist/**`, because Vercel's CLI takes the first for the directory alone. On the upgrade's branch, before any such line, `git ls-files -ci --exclude-from=.vercelignore` lists the committed files a build would go without. An app with a `.nowignore` moves its lines into `.vercelignore` and deletes it: Vercel's CLI refuses a folder with both.

If a release adds a scaffold-once file the app does not have yet, `copier update` writes it, but what it needs in `package.json` or `tsconfig.json` is a step by hand. Storybook is one: see the runbook's "Storybook previews: a second Vercel project".

To upgrade by hand instead, do the same steps in the same order on a clean branch:

```sh
version=X.Y.Z
# package.json: "@wwchen/stack": "X.Y.Z", the same for any @wwchen/stack-* package, and the peers from `npm view @wwchen/stack@$version peerDependencies`
# .github/workflows/ci.yml: app-ci.yml@vX.Y.Z
pnpm install && git commit -am "chore: bump @wwchen/stack to $version"
uvx --from copier==9.19.1 copier update --trust --defaults --vcs-ref "v$version" --data "stack_version=$version"
pnpm exec stack sync
```

`copier update` runs its tasks in the order above. To run them one at a time instead, keep that order: `pnpm install`, `pnpm dlx @wwchen/stack-upgrade@$version`, `pnpm exec stack db:upgrade`, `pnpm exec stack sync`. The upgrade always comes before `stack sync`, which writes the blocks of the packages `package.json` lists as the upgrade leaves it.

## The release's upgrade: `@wwchen/stack-upgrade`

The codemod runs in each app's upgrade PR. Every release publishes `@wwchen/stack-upgrade` at its version, holding the edits that move the app's own files (scaffold-once files and everything the app wrote) onto that release, and Copier's task runs it with `pnpm dlx` after the install; it is never installed in the app. It refuses (exit 1) unless the app has that version of `@wwchen/stack` installed. Each of its edits is a no-op on an app already moved, so a second run says `nothing to change`; what each release's upgrade rewrites is in that release's section below.

It reads the code's syntax tree (in a stylesheet, the `@import` rules outside its comments), and formats each file it rewrites with the app's Biome, keeping a file's opening comments directly above its first import where they were (Biome's import sorter puts a blank line under them when it moves the import that was first). A shape it cannot rewrite it leaves as it is and prints as `<file>:<line>: <what to change by hand>`, still with exit 0. The `copier-update` PR's description lists those lines under **stack-upgrade left these to change by hand**, and on any Actions run the upgrade also lists every one in the run's summary under that heading, and marks the first ones on their files with warning annotations (GitHub keeps only the first few per step): work through them on the PR's branch before merging. A file with merge-conflict markers, or one that does not parse, is listed and left alone; fix it and run the upgrade again.

## A change to the stack's tables

An app's `drizzle/` is its own migration history: `copier update` never writes into it. When a release changes a table the stack owns, the Copier task `stack db:upgrade` generates the migration into `drizzle/` as `stack_<version>`, and it lands in the upgrade PR; review it there. App CI runs `stack check`, whose database check fails while `src/db/schema.ts` has a change `drizzle/` has no migration for. The Vercel build applies the migration before the new code serves, so merge it with the upgrade, never after.

**Releasing the stack:** a release that changes a package's tables says so under a **Database** heading in its release notes, naming the tables and what changed, so an app's owner knows the upgrade PR carries a migration to review. release-please writes the notes from commit subjects only, so the owner adds the heading to the release-please PR before merging it.

## Moving onto `@wwchen/stack-auth` and `@wwchen/stack-notify`

Auth and mail moved out of `@wwchen/stack` into their own packages in 0.7. The old paths (`@wwchen/stack/auth`, `/auth/better-auth`, `/auth/proxy`, `/mail`) were deprecated in 0.7 and are gone from 0.8.

**Before the upgrade, so it installs on release day.** Where the app sets `minimumReleaseAge`, pnpm holds back a version that long after it is published, unless `pnpm-workspace.yaml` exempts it by name. A new app's file exempts every package of the suite, but an existing app's is scaffold-once, so `copier update` never adds the two new names. From 0.7 on, the upgrade keeps the list current (in 0.7 to 0.9 the Copier task `stack migrate-suite`, from 0.10 `@wwchen/stack-upgrade`): it adds `@wwchen/stack` and every `@wwchen/stack-*` package the app depends on to `minimumReleaseAgeExclude` where the list does not exempt them yet (or adds the key where only `minimumReleaseAge` is set). The upgrade to this release itself still needs one edit by hand, because the workflow installs the new packages before any of this release's code runs. Add the two new names under `@wwchen/stack` in the app's `minimumReleaseAgeExclude`, leaving its other entries as they are, or the upgrade PR's install is held until the packages are older than the hold. A file from the template then reads:

```yaml
minimumReleaseAgeExclude:
  - "@wwchen/stack"
  - "@wwchen/stack-auth"
  - "@wwchen/stack-notify"
  - "@lew-ds/*"
```

The upgrade PR does the rest by itself. Its Copier task (`stack migrate-suite` in 0.7 to 0.9, `@wwchen/stack-upgrade` from 0.10) adds both packages to `package.json` at the stack's version and to `minimumReleaseAgeExclude`, and moves every import of an old path to the new package. On an app already moved, it says `nothing to change`.

## 0.8: no sign-in limits, no deprecated paths

0.8 removes every sign-in limit (magic links, Google starts, passwords, the `/api/auth/*` routes), the old import paths, and the provider's Better Auth `instance`. `src/lib/auth.ts` is the app's own file, so its upgrade PR fails typecheck until these are done by hand; TypeScript names each line:

- `src/lib/auth.ts`: drop `rateLimit` from `betterAuthProvider`'s `tables` and its `rateLimit` option, and `createAuth`'s `rateLimitPerHour`, `passwordRateLimitPerHour`, `passwordRateLimitPerAccountPerHour` and `trustedProxyHops`.
- `rate_limited` is no longer an `AuthResult` or `PasswordSetResult` code: drop the code that handles it.
- A session carries `createdAt`, when it signed in: read it instead of Better Auth's own session, and add it to any `Session` a test builds.
- `AUTH_RATE_LIMIT_PER_HOUR` is no longer read; delete it from the deployment's variables whenever convenient.

Keep exporting `rateLimit` from `src/db/schema.ts`: the `rate_limit` table stays in 0.8, unused, so no migration drops it while the deployment before the upgrade still writes to it. 0.9 drops it.

## 0.9: the `rate_limit` table is dropped

`authTables()` no longer returns `rateLimit`. The upgrade's `stack db:upgrade` generates the migration that drops the table (`stack_0_9_0`); review it (it should be one `DROP TABLE "rate_limit"`) and commit it with the upgrade.

- **Deploy 0.8 to production first.** The migration runs in the build while the previous deployment still serves; a deployment before 0.8 still writes sign-in limits to `rate_limit`, and its sign-ins fail from the moment the table is gone until the new deployment takes over. 0.9 names 0.8.0 in `stack.requiresDeployed`, so the `copier-update` workflow takes an app on 0.7 or earlier to 0.8 first and to 0.9 on its next run. The workflow reads the app's `package.json`, not what is deployed: merge the 0.9 PR only once 0.8 is live.
- `src/db/schema.ts` is the app's own file: drop `rateLimit` from its `authTables()` export by hand, or typecheck fails.
- `pnpm db:generate` takes a name: `pnpm db:generate add_widgets` runs `stack db:generate`, which refuses to run without one, so `drizzle/` says what each migration does instead of drizzle-kit's random words. `package.json` is scaffolded once and `copier update` never touches it, so change the script by hand: `"db:generate": "stack db:generate"`. Until then the app's migrations keep drizzle-kit's random names. A permission rule that allows exactly `pnpm db:generate` needs a wildcard too. Migrations already in `drizzle/` keep their names: renaming one breaks the journal and snapshots that refer to it.

## 0.10: packages composed in `stack.config.ts`

0.10 makes `@wwchen/stack` a core that runs the packages an app composes. `stack vercel-build` and `stack doctor` are `@wwchen/stack-infra`'s commands, and `stack user:create` and `stack user:role` are `@wwchen/stack-auth`'s; each package defines its own environment variables as a fragment, `apiHandler` takes a gate, `healthRoute` takes checks, and `safeNext` and `clientIp` are the core's, in `@wwchen/stack/http`. The codemod runs in each app's upgrade PR: Copier's task runs `@wwchen/stack-upgrade@0.10.0`, which makes the edits below and leaves a list of what it could not.

### `stack.config.ts`

`stack.config.ts`, at the app's root, lists the packages the app composes:

```ts
import { defineStack } from "@wwchen/stack";
import { authCommands } from "@wwchen/stack-auth/stack";
import { infra } from "@wwchen/stack-infra/stack";
import { notify } from "@wwchen/stack-notify/stack";

export default defineStack({
  packages: [
    infra(),
    notify(),
    authCommands({ auth: () => import("./src/lib/auth.ts").then((m) => m.auth) }),
  ],
});
```

Each package listed gives the `stack` command its commands (`vercel-build` and `doctor` from `infra()`, `user:create` and `user:role` from `authCommands`), its build steps and `stack doctor` checks, and its marked blocks, which `stack sync-blocks` writes into `AGENTS.md`, `CLAUDE.md`, `.gitignore` and `.env.example`. The core's own commands, build step, checks and blocks come first, then each package in the file's order. Without `infra()` there is no `stack vercel-build`, and Vercel's build command (`pnpm exec stack vercel-build`) fails.

Copier writes the file for a new app and never overwrites it after: `copier update` leaves it out, so it is the app's own. The upgrade writes it once, when the app has none; adding or dropping a package later is an edit by hand.

### What the upgrade rewrites

- **`package.json`:** adds `@wwchen/stack-infra`, and whichever of `@wwchen/stack-auth` and `@wwchen/stack-notify` the app lacks, to `dependencies` at the stack's version.
- **`pnpm-workspace.yaml`:** lists `@wwchen/stack`, every `@wwchen/stack-*` package in `package.json`, and `@wwchen/stack-upgrade` in `minimumReleaseAgeExclude`, after its last `@wwchen/` entry (or adds the key after `minimumReleaseAge` when only that is set), so the install that follows is not held.
- **`stack.config.ts`:** written when the app has none, composing `infra()`, then `notify()` when the app depends on `@wwchen/stack-notify`, then `authCommands` when it depends on `@wwchen/stack-auth` and `src/lib/auth.ts` exports `auth`.
- **The env, onto fragments:** in every file that imports `stackEnvSchema`, `stackProductionRequired`, `stackGroups` or `stackEnv` from `@wwchen/stack/env`, `defineEnv({ schema: { ...stackEnvSchema, …own }, productionRequired: [...stackProductionRequired, …], groups: { ...stackGroups, … } })` becomes `defineEnv({ fragments: [coreEnv, dbEnv, …], schema: { …own }, … })`, and a bare `stackEnv()` the same with no fields of its own. The fragments are `coreEnv` and `dbEnv` always, `connectionsEnv` when any file imports `@wwchen/stack/connections` or names `TOKEN_ENCRYPTION_KEY`, and `authEnv` and `notifyEnv` when the app depends on auth and notify; their imports are added. A field of the app's own `schema` that a fragment defines too is removed when it is a plain string (`z.string()`, with at most an `.optional()` and a string `.default(…)`), because the fragment's definition takes its place; any other such field is a line to change by hand (below).
- **`apiHandler`, onto a gate:** `apiHandler({ auth: X, admin: Y, …rest }, fn)` becomes `apiHandler({ gate: X.gate({ admin: Y }), …rest }, fn)` in any file, and `X.gate()` without `admin`.
- **`healthRoute`, onto checks:** `healthRoute({ db: D, migrationsFolder: M, token })` becomes `healthRoute({ token, checks: [databaseCheck(D, { migrationsFolder: M })] })`, with `databaseCheck` imported from `@wwchen/stack/db`.
- **`vitest.config.ts`,** when the app depends on auth: `stackVitestConfig({ test: { env: { ...authTestEnv, …existing } } })`, with `authTestEnv` (auth's test-only secret) imported from `@wwchen/stack-auth/env`. In both `vitest.config.ts` and the env's file, the template's comment on the call it rewrites takes this release's text.
- **`safeNext` and `clientIp`:** their imports and re-exports from `@wwchen/stack-auth` move to `@wwchen/stack/http`; a declaration that names other auth exports too is split in two.
- **`AGENTS.md`, `CLAUDE.md`, `.gitignore` and `.env.example`:** the template's comment on where the app's own text goes takes this release's text, which speaks of the stack's blocks (one per composed package), not one block. A comment in the app's own words is left as it is.

It also moves any import still on a path the suite's packages took (`@wwchen/stack/auth`, `/mail`, …), then formats the files it rewrote with the app's Biome, writes them, and installs, so Copier's next tasks load the new `stack.config.ts`.

### The lines it leaves to change by hand

Each line reads `<file>:<line>: <what to change by hand>`. A PR that 0.9's `copier-update` opens (the 0.10 PR, and the 0.11 PR of an app that takes 0.11 straight from 0.9) does not list them in its description: an app's `copier-update` is the copy from its previous release, and 0.9's does not collect them. They are on the page of the workflow run that opened the PR (from the PR's checks, or the Actions tab): the run's summary lists every one under **stack-upgrade left these to change by hand**, and warning annotations mark the first ones on their files (GitHub keeps only the first few per step). Read them in the summary: a second run does not say every one again (`NAME is defined by …`, below, is said only on the run that moves the env onto fragments, and so is the line on a field it removed). Once the app's `copier-update` is 0.10's or later, the PR's description lists them. Among them:

- a call in a shape it does not rewrite: `apiHandler` options that spread an object or name both `auth` and `gate`, `healthRoute` with both `db` and `checks`, a `defineEnv` whose options it cannot lay out, a `vitest.config.ts` that does not call `stackVitestConfig`;
- `StackEnv`, which `@wwchen/stack/env` does not export: use the type of the app's env (`typeof env`);
- `stack.config.ts: … add authCommands(…) to its packages`, when the app depends on auth but `src/lib/auth.ts` is missing or exports no `auth`: without it `stack user:create` and `stack user:role` are missing;
- a string or mock that names one of the stack's old paths;
- `reword this comment: …`, for a comment of the app's own wording on the `defineEnv` call or `vitest.config.ts`'s `stackVitestConfig` call that the rewrite makes false (the template's own text of either the upgrade rewrites to this release's);
- `Biome could not format …; run pnpm lint:fix`, with what Biome said.

**`<file>:<line>: NAME is defined by <fragment>: remove the app's own, and set its value in the environment`** needs doing before the app runs again. The app's own `schema` defines a variable a fragment defines too, with checks of its own (a format, a length, an enum), so the upgrade leaves it, and `defineEnv` throws `NAME is defined by <fragment>: remove it from the app's schema` wherever the env loads: the app fails at startup, and its build and tests fail, until the app's field is removed. A package's variable is the package's, its default included: an app never defines it again, and sets the value it wants in its environment (`.env` locally, the deployment's variables on Vercel) instead.

`<file>:<line>: NAME is defined by <fragment>, so the upgrade removed the app's own field; …` says what the app carries over from a plain string field the upgrade removed: its default, which no longer applies (set that value in the environment wherever the app relies on it, as above), and a comment that was above the field, which stays where it was.

### Order on the hand path

Without the `copier-update` workflow, follow the hand path above (`copier update`, or its tasks one at a time in the order it gives). Run `stack sync-blocks` before the upgrade and the blocks come out short: `stack sync-blocks` writes the blocks of the packages `stack.config.ts` composes, and until the upgrade writes that file the app composes none, so sign-in's and mail's blocks are missing from `AGENTS.md`, `CLAUDE.md`, `.gitignore` and `.env.example`. Run `stack sync-blocks` again after the upgrade and they are written.

### pnpm's release-age hold

Nothing to add by hand for this release. pnpm 12.14.0 refuses a version younger than the hold only where `minimumReleaseAge` is set; where the app sets none, its default of a day applies loosely: it installs the newer version and writes it, with its version, into `pnpm-workspace.yaml`'s `minimumReleaseAgeExclude`, and the workflow's bump commit carries that line. A `minimumReleaseAge` in `pnpm-workspace.yaml` holds `pnpm install` but not `pnpm dlx`, so Copier's task runs the upgrade on the day it ships whether or not the app's `minimumReleaseAgeExclude` lists `@wwchen/stack-upgrade`. The upgrade then lists `@wwchen/stack-infra`, and itself, in `minimumReleaseAgeExclude` before its own install, so that install is not held either.

A hold set anywhere else does hold `pnpm dlx` back: a `minimum-release-age` in the app's `.npmrc`, a `minimumReleaseAge` in your user-level pnpm config (`~/.config/pnpm/config.yaml`, which matters on the hand path on your own machine), or a `--config.minimum-release-age` flag. Neither `minimumReleaseAgeExclude` nor a `--config` flag exempts a package from it there. With one, move the app's setting into `pnpm-workspace.yaml`, leave the user-level one out for the upgrade's run, or run the upgrade once the release is older than the hold.

## 0.11: packages from `package.json`, the database in `@wwchen/stack-db`

0.11 makes the app's `package.json` the only list of its stack packages: the `stack` command composes each dependency that exports `./stack`, and `stack.config.ts` holds only settings: the core's, and those a package takes (sign-in's, `defineStack({ settings: [authSettings({ auth: … })] })`). The database (the client, its variables, the Neon branch and migration commands, the migrate build step, its doctor checks and agent rules) is `@wwchen/stack-db`, and `@wwchen/stack` has none of it. `stack sync` writes the blocks, the files each package owns, recorded in `stack.files.json`, and the generated modules in `src/stack/`; `stack` runs it under 0.10's name, `stack sync-blocks`, too, which the copier-update workflow and the routes test of an app made before 0.11 run. The codemod runs in each app's upgrade PR: Copier's task runs `@wwchen/stack-upgrade@0.11.0`, which makes the edits below and leaves a list of what it could not.

**Before the upgrade, so it installs on release day.** Where the app sets `minimumReleaseAge` and lists `@wwchen/stack-auth`, add `"@wwchen/stack-db"` to its `minimumReleaseAgeExclude` by hand first (or put `"@wwchen/*"` in place of its `@wwchen/` entries, which is what the upgrade writes). The workflow moves `@wwchen/stack-auth` to 0.11 and installs before any of this release's code runs, and that install brings in `@wwchen/stack-db`, which sign-in needs as a peer and which ships the same day; a list that names the packages one by one does not exempt it, so pnpm holds it back and the run fails before it opens the PR. An app without `@wwchen/stack-auth` needs nothing, and nor does one without a `minimumReleaseAge` of its own: pnpm's default day installs `@wwchen/stack-db` anyway and writes `@wwchen/stack-db@0.11.0` into the list, which the upgrade folds into the pattern.

### What the upgrade rewrites

- **`package.json`:** adds `@wwchen/stack-db` to `dependencies` at the stack's version when the app uses the database (it imports 0.10's `@wwchen/stack/db` paths, has a `drizzle.config.ts`, or lists `@wwchen/stack-auth`). In `scripts`, `stack sync-blocks` becomes `stack sync`.
- **`pnpm-workspace.yaml`:** `minimumReleaseAgeExclude` exempts every package of the stack, the upgrade among them, with one pattern, `"@wwchen/*"`, which takes the place of the list's `@wwchen/` entries (keeping the first one's quote and comment), so a package a later release adds is exempt before its first install. Where only `minimumReleaseAge` is set, the key is added after it; with neither, nothing changes. 0.10's template comment above the list takes this release's.
- **Database imports:** `@wwchen/stack/db`, `/db/env`, `/db/branches` and `/db/testing` become `@wwchen/stack-db`, `@wwchen/stack-db/env`, `/branches` and `/testing`, in static and dynamic imports, `import type`, and `vi.mock`.
- **`stack.config.ts`:** 0.10's `defineStack({ packages: [...] })` becomes `defineStack({ settings: [...] })`, `authCommands({ auth })` becoming `authSettings({ auth })` with its loader as it is. An app that has no such file, or one that held nothing of its own, gets the file the template writes ([0.17](#017-settings-that-reach-the-running-app)).
- **The env, onto the generated fragments:** `defineEnv({ fragments: [coreEnv, dbEnv, …] })` takes `fragments` from `src/stack/env.ts`, followed by any fragment of the app's own, and the app's own schema drops `ALLOW_REMOTE_DATABASE` and `ENV_FILE`, which `dbEnv` defines. A list that names only some of the packages' fragments is the app's choice, and is left as it is.
- **`vitest.config.ts`:** `stackVitestConfig(…, { fragments })`, with `fragments` from `./src/stack/env.ts`. `authTestEnv` and the `setupFiles` entry for 0.10's isolate module go, because each package's test values (auth's secret, the database's closed-port `DATABASE_URL`) arrive through `fragments`.
- **`stack.files.json`:** the files the packages own at these paths are recorded when they carry the stack's `Owned by` mark, so `stack sync` writes them from then on: `src/app/api/health/route.ts`, `next.config.ts` and `.claude/rules/stack-ui.md` (`@wwchen/stack`), `.claude/rules/stack-database.md` (`@wwchen/stack-db`), and `src/proxy.ts`, `src/app/api/auth/[...all]/route.ts` and `src/app/(auth)/actions.ts` (`@wwchen/stack-auth`).

It then formats the files it rewrote with the app's Biome, writes them and installs, so Copier's next tasks, `stack db:upgrade` and `stack sync`, find the packages.

### The lines it leaves to change by hand

Each line reads `<file>:<line>: <what to change by hand>`, listed in the PR's description (on the workflow run's page instead for an app that takes 0.11 straight from 0.9, as [0.10's lines](#the-lines-it-leaves-to-change-by-hand) say). Among them:

- **`<path>:1: stack sync writes this file: move your code out of it or delete it, then run stack sync`:** the app has a file at a path a package owns, and it is not marked as the stack's. `stack sync` writes nothing until it is gone, so move the app's own code out of it first.
- `stack.config.ts: the app lists @wwchen/stack-auth, and …; write a stack.config.ts whose default export is defineStack({ settings: [authSettings({ auth: … })] })`, when the auth object is not at `src/lib/auth.ts`: without it every `stack` command refuses to run.
- a `stack.config.ts` in a shape it does not rewrite (options besides `packages`, a package given options, a name used outside the list, code or a comment of the app's own in a file with no settings to give): make its default export the settings, or `defineStack({ settings: [] })` in an app without sign-in, and remove the packages' imports;
- a `defineEnv` whose `fragments` it cannot read, and a `vitest.config.ts` that does not call `stackVitestConfig` or whose options it cannot lay out: pass the generated `fragments` by hand (`stackVitestConfig` refuses a call without them), or the app's tests get no package's test values and could reach a real database;
- a `"@wwchen/stack/testing/isolate"` in `setupFiles` or elsewhere, a use of `authTestEnv` that is not an `env` entry, and a path under `@wwchen/stack/db` that no package exports: remove it, or import the name from `@wwchen/stack-db` or one of its subpaths (`/env`, `/branches`, `/testing`);
- a string that names a moved path outside an import (change it to the `@wwchen/stack-db` path), and a string `"sync-blocks"` (`stack` runs it as `sync`, so renaming it to `"sync"` is optional);
- `the health route runs its checks from @/stack/health and never imports @/lib/db, so this mock does not reach it: …`, for a test that mocks `@/lib/db` where it loads `@/app/api/health/route`, as the template's routes test of an app made before 0.11 does (`copier update` never rewrites `tests/`): a test that keeps the route off the database this way passes whatever the route does, so mock `@/stack/health`'s `healthChecks` instead, as the template's `tests/integration/routes.test.ts` does; a test that points the route at a test database this way sets `DATABASE_URL` instead, which the database check opens its own connection to;
- `reword this comment: …`, `Biome could not format …; run pnpm lint:fix`, as in 0.10.

### The app's own files the packages read

The files a package owns import modules that are the app's own code, and the database's commands read more of it. `stack sync` never writes them; each package's README shows them, and `stack check` names each one that is missing (`<package>: <file>: missing: …`), so an upgrade PR whose app lacks one fails its CI until the file is written:

- `@wwchen/stack`: `src/lib/env.ts`, which exports `env` (`defineEnv` over the generated `fragments`), for the health route, which imports it as `@/lib/env`; and `next.config.app.ts`, whose default export is the app's own Next config, for `next.config.ts`.
- `@wwchen/stack-auth`: `src/lib/auth.ts`, which exports `auth`, the app's `createAuth` object, for its route and sign-in actions, which import it as `@/lib/auth`.
- `@wwchen/stack-db`: `drizzle.config.ts`, `src/db/schema.ts`, `src/lib/db.ts` and `db/seed.ts`, which its commands read.

The template writes every one for a new app. An app that keeps one elsewhere (its env in `src/env.ts`, say) writes a file at the stack's path that re-exports it (`export { env } from "../env.ts";`).

### Order

Run the upgrade before `stack sync`, as `copier update` does: `stack sync` writes the blocks, files and generated modules of the packages `package.json` lists, which the upgrade has just completed. `stack check` is what app CI runs (`stack sync --check` and each package's checks, among them each package's check of the app's own files it reads and the database's `db:check`); run it on the branch before merging.

An app without a database has no `@wwchen/stack-db` to add, and the upgrade adds none to it: `drizzle/`, `src/lib/db.ts` and the Neon commands are not part of it. To add the database to an app later, see `packages/db/README.md`.

## 0.12: the UI moves into `@wwchen/stack-fe`

0.12 moves the front end out of `@wwchen/stack` into `@wwchen/stack-fe`, which every app lists: the lew-ds components and the theme cookie's helpers, the icon check, the stack's stylesheets, the Storybook preview's helpers, the Design system section of the agent blocks, the UI rules (`.claude/rules/stack-ui.md`), Storybook's config (`.storybook/main.ts`), the Storybook preview's Vercel config (`storybook-deploy/vercel.json`) and the UI's Biome settings. `@wwchen/stack` has none of it: it exports no `@wwchen/stack/ui` or `@wwchen/stack/storybook` path. No version of an LDS, Tailwind or Storybook package changes. The codemod runs in each app's upgrade PR: Copier's task runs `@wwchen/stack-upgrade@0.12.0`, which makes the edits below and leaves a list of what it could not.

Nothing goes into pnpm's release-age hold by hand first: no package the workflow installs before the upgrade needs `@wwchen/stack-fe`, and the upgrade's own install finds it exempt, by the pattern `"@wwchen/*"` that 0.11's upgrade writes where the app sets a `minimumReleaseAge`.

### What the upgrade rewrites

- **`package.json`:** adds `@wwchen/stack-fe` to `dependencies` at the stack's version, in every app.
- **The UI's imports:** `@wwchen/stack/ui` becomes `@wwchen/stack-fe`, `@wwchen/stack/ui/icons` becomes `@wwchen/stack-fe/icons`, `@wwchen/stack/ui/globals.css` and `@wwchen/stack/ui/app.css` become `@wwchen/stack-fe/globals.css` and `@wwchen/stack-fe/app.css`, and `@wwchen/stack/storybook` becomes `@wwchen/stack-fe/storybook`, in static and dynamic imports, `import type`, re-exports and `vi.mock`, in every TypeScript file git tracks (`.storybook/preview.tsx` among them).
- **Stylesheets:** in every `.css` file git tracks, an `@import` of `@wwchen/stack/ui/globals.css` or `@wwchen/stack/ui/app.css` takes fe's path, written as `"…"`, `'…'`, `url("…")` or `url('…')`, keeping its quote and what follows it (`layer(lds)`). A path in a comment stays as it is; an old path anywhere else in a stylesheet is a line to change by hand (below).
- **`biome.json` or `biome.jsonc`:** where `biome.json`'s `extends` lists `@wwchen/stack/configs/biome.json`, `@wwchen/stack-fe/configs/biome.json` goes right after it. fe's config holds the UI's settings (Storybook's build output ignored, Tailwind's directives parsed in CSS), and the core's holds none. An app with no `biome.json` and a `biome.jsonc` (the name under which Biome reads comments) gets the same edit in `biome.jsonc`, keeping its comments. A config that does not extend the core's config holds the app's own settings, and keeps them: nothing changes there.
- **`stack.files.json`:** fe's files are recorded to `@wwchen/stack-fe`, so `stack sync` writes them from then on: `.storybook/main.ts` when it carries the stack's `Owned by` mark, and `storybook-deploy/vercel.json`, which is JSON and carries none, when every field but `ignoreCommand` is the template's. `.claude/rules/stack-ui.md` is recorded already, to `@wwchen/stack`, and `stack sync` hands it to `@wwchen/stack-fe`; on an app that takes 0.12 straight from 0.10, 0.11's step records it in the same run.

It then formats the files it rewrote, the Biome config among them, with the app's Biome, writes them and installs, so Copier's next tasks find `@wwchen/stack-fe`.

### The lines it leaves to change by hand

Each line reads `<file>:<line>: <what to change by hand>`, listed in the PR's description. Among them:

- `"<path>" is not a path @wwchen/stack or @wwchen/stack-fe exports; …`, for an import of a path under `@wwchen/stack/ui` or `@wwchen/stack/storybook` that fe does not export, in TypeScript or in a stylesheet's `@import`: import it from `@wwchen/stack-fe` or one of its subpaths (`/icons`, `/storybook`, `/globals.css`, `/app.css`);
- `a string names "<path>" outside an import, …`, for a string that is one of the five moved paths outside an import, said on every run while it is there: change it to fe's path where it names the module;
- `"<path>" is a path @wwchen/stack does not export, written where the upgrade does not move it …`, for an old UI path a stylesheet names outside a comment where the stylesheet edit does not reach it (an unquoted `url(@wwchen/stack/ui/globals.css)`, a path outside an `@import`), said on every run while it is there: change it to fe's path;
- `.storybook/main.ts:1: stack sync writes this file: …` and `storybook-deploy/vercel.json:1: stack sync writes this file: …`, for a Storybook config without the stack's mark, and for a preview config that is not the template's but for its `ignoreCommand` (its own `installCommand`, a key such as `crons`, text that is not JSON, conflict markers): `stack sync` writes nothing while the app's file is there unrecorded, so move the app's own setup out of it (Storybook's goes in `.storybook/preview.tsx`) or delete it, then run `stack sync`;
- `biome.json:<line>: does not parse (…); fix it, then run the upgrade again`, and `biome.json: resolve the merge conflict, then run the upgrade again` (each naming `biome.jsonc` where that is the app's config): fix the file and run the upgrade again, or add `@wwchen/stack-fe/configs/biome.json` after the core's config by hand;
- `Biome could not format …; run pnpm lint:fix`, with what Biome said, as in 0.10. Biome reads comments and trailing commas only in a `biome.jsonc`, so a `biome.json` with either still gets fe's config, and this line carries Biome's own error on it.

### After it

`stack sync`, the task after the upgrade, writes fe's three files: `.claude/rules/stack-ui.md`, `.storybook/main.ts` and `storybook-deploy/vercel.json`. In `CLAUDE.md` and `AGENTS.md` the Design system section moves to the end of the stack's blocks: the core's block holds none, and `stack sync` appends fe's block, the section and Storybook's command, after the file's last block of the stack. Its text is the same, with fe's paths. `.gitignore`'s `storybook-static` entry moves into fe's block the same way.

App CI always builds Storybook: `app-ci.yml@v0.12.0` runs `pnpm storybook:build` whether or not the app has the script. An app without Storybook adds the scripts, devDependencies, `tsconfig.json` include and `.storybook/preview.tsx` that `packages/fe/README.md` lists under "What an app writes"; fe's `.storybook/main.ts` loads Tailwind through `@tailwindcss/vite`.

### Order

Run the upgrade, then `stack sync`, as `copier update` does: the upgrade lists `@wwchen/stack-fe` in `package.json` and records the app's Storybook files to it, and `stack sync` writes the blocks and files of the packages `package.json` lists. Run `stack sync` before the upgrade and it drops the Design system section and deletes `.claude/rules/stack-ui.md`, which no package it composes owns yet; run it again after the upgrade and fe's block and files are written. Then `stack check` and the Storybook build, both of which app CI runs: run them on the branch before merging.

## 0.13: connected accounts move into `@wwchen/stack-connections`

0.13 moves connected accounts out of `@wwchen/stack` into `@wwchen/stack-connections`, which an app lists only when it connects its people's accounts at other services: `connectionTable`, `createConnections`, the `ConnectionProvider` type, the token encryption, the `connectionsEnv` fragment (`TOKEN_ENCRYPTION_KEY`), the package's agent rules (`.claude/rules/stack-connections.md`) and `stack doctor`'s two checks of the key. `@wwchen/stack` has none of it: it exports no `@wwchen/stack/connections` or `@wwchen/stack/connections/env` path, and names no `TOKEN_ENCRYPTION_KEY`. The stored token format and the key's value are unchanged, so no stored token needs re-encrypting and no variable in Vercel changes. The codemod runs in each app's upgrade PR: Copier's task runs `@wwchen/stack-upgrade@0.13.0`, which makes the edits below and leaves a list of what it could not.

Nothing goes into pnpm's release-age hold by hand first: no package the workflow installs before the upgrade needs `@wwchen/stack-connections`, and the upgrade's own install finds it exempt, by the pattern `"@wwchen/*"` that 0.11's upgrade writes where the app sets a `minimumReleaseAge`.

### What the upgrade rewrites

- **`package.json`:** adds `@wwchen/stack-connections` to `dependencies` at the stack's version when a TypeScript file refers to `@wwchen/stack/connections` or its `/env` subpath, or, on an app that listed no `@wwchen/stack-infra` (one from before 0.10), when a file names `TOKEN_ENCRYPTION_KEY`. On an app from 0.10 on, the variable alone is no sign: one that dropped connected accounts and keeps a key of its own is not given the package. An app with neither is left as it is.
- **The imports:** `@wwchen/stack/connections` becomes `@wwchen/stack-connections` and `@wwchen/stack/connections/env` becomes `@wwchen/stack-connections/env`, in static and dynamic imports, `import type`, re-exports and `vi.mock`, in every TypeScript file git tracks.
- **The env:** `defineEnv({ fragments: [...fragments, connectionsEnv] })` becomes `defineEnv({ fragments })`, because the generated `fragments` carries `connectionsEnv` once the app lists the package, and listed twice `defineEnv` throws "TOKEN_ENCRYPTION_KEY is defined twice" when the app starts. A fragment of the app's own stays after `fragments`, and an import of `connectionsEnv` left unused is removed.

It then formats the files it rewrote with the app's Biome, writes them and installs, so Copier's next tasks find `@wwchen/stack-connections`.

### The lines it leaves to change by hand

Each line reads `<file>:<line>: <what to change by hand>`, listed in the PR's description. Among them:

- `"<path>" is not a path @wwchen/stack-connections exports; …`, for an import of a path under `@wwchen/stack/connections` that the package does not export: import it from `@wwchen/stack-connections` or `@wwchen/stack-connections/env`;
- `a string names "<path>" outside an import, …`, for a string that is exactly one of the two moved paths outside an import, said on every run while it is there: change it to the package's path where it names the module;
- `defineEnv's fragments is not a list the upgrade can read; …`, for a `fragments` that is neither the generated `fragments` nor a list that spreads it: make it the generated `fragments`, followed by any fragment of the app's own, without `connectionsEnv`;
- ``reword this comment: it names `connectionsEnv`, …``, for the app's own comment on a `defineEnv` call the upgrade rewrote, when it names `connectionsEnv`: say that the generated `fragments` carries connected accounts' variables. It is said only on the run that rewrites the call.

### The refusal without `@wwchen/stack-db`

The package's `stack` entry refuses every command, Copier's tasks among them, in an app without the database package, and connected accounts keep their tokens in the database. An app that gets `@wwchen/stack-connections` from the rule above and lists no `@wwchen/stack-db` (and is not given it by 0.11's step in the same run) is refused before any file is written, with exit 1: "This app uses connected accounts (@wwchen/stack-connections), which keep their tokens in the database: add @wwchen/stack-db first, or drop the connected-accounts code, then run the upgrade again. Nothing was changed."

### After it

`stack sync`, the task after the upgrade, writes the package's blocks (its `CLAUDE.md` and `AGENTS.md` sections and its `.env.example` line) and `.claude/rules/stack-connections.md`. The template's `connections` question is for a new app, and its starter files (`src/lib/connections.ts` and the connect routes) are scaffold-once: `copier update` never overwrites an app's own.

### Order

Run the upgrade, then `stack sync`, as `copier update` does: the upgrade lists `@wwchen/stack-connections` in `package.json`, and `stack sync` writes the blocks and files of the packages `package.json` lists. Run `stack sync` before the upgrade and the connected-accounts section of the blocks is not written yet. Then `stack check` and `stack doctor`, which warns when Preview shares Production's `TOKEN_ENCRYPTION_KEY` or Production has none.

## 0.14: assume roles

0.14 adds to `@wwchen/stack-auth` what an admin needs to see the app as other people do, and what a developer or test needs to get into a lower environment without mail: viewing as a user, impersonating a person, and signing in without mail, each set per environment in `stack.config.ts`'s `authSettings({ assume })` and recorded in a new `assume_event` table. It is described in [`@wwchen/stack-auth`'s README](../packages/auth/README.md#assume-roles-view-as-a-user-impersonate-sign-in-without-mail). The codemod runs in each app's upgrade PR: Copier's task runs `@wwchen/stack-upgrade@0.14.0`, which makes the edits below and leaves a list of what it could not. An app with no sign-in has nothing to do.

What an app gets without choosing it: the defaults (`viewAsUser` on in every environment; `impersonate` `"see"` in production and `"act"` in preview and development; `signInWithoutMail` `"secret"` on preview and on in development, never in production), applied by `stack sync`, which writes them to `src/stack/settings.ts`, and writes the mail-free route `src/app/api/auth/without-mail/route.ts`, the new actions in `src/app/(auth)/actions.ts` and the three components `assume-banner.tsx`, `assume-picker.tsx` and `sign-in-without-mail.tsx`. Until the picker is placed, no one can start acting, because its actions are the only door; until the form is placed, signing in without mail is reached only through its route, which on a preview needs `PREVIEW_SIGN_IN_SECRET`.

### What the upgrade rewrites

- **`src/db/schema.ts`:** `export const { appUser, session, account, verification } = authTables()` gains `assumeEvent`, so `stack db:upgrade` generates the table. The session's two acting columns need nothing: the session table is already exported.
- **`src/lib/auth.ts`:** `createAuth({ provider })` gains `config: authConfig`, which carries the `assume` settings, imported from `../stack/settings.ts` (relative to the file, with its `.ts` extension, since the CLI loads the auth object with Node's type stripping), and `betterAuthProvider`'s `tables` gains `assumeEvent` beside the four it lists. Both are required, so an app that still lacks either fails typecheck.

A file it rewrote is formatted with the app's Biome. On an app already moved it says `nothing to change`.

### The database

The release adds the `assume_event` table and two columns on `session` (`impersonating_user_id`, nullable, `on delete set null`, and `view_as_user`, not null, default false), all additive. `stack db:upgrade`, Copier's task after the upgrade, generates the migration into `drizzle/` as `stack_0_14_0`; review it in the PR, and see [A change to the stack's tables](#a-change-to-the-stacks-tables).

### The lines it leaves to change by hand

Each line reads `<file>:<line>: <what to change by hand>`, listed in the PR's description. Typecheck fails until each is done. Among them:

- a line about a `createAuth` call it cannot give `config`, one of those [0.17's section](#017-settings-that-reach-the-running-app) lists: pass `config: authConfig`, imported from `src/stack/settings.ts`, which `stack sync` writes from `stack.config.ts`'s settings;
- `betterAuthProvider's tables is not an object the upgrade can read; add sign-in's assumeEvent table to it, …`: add `assumeEvent`, which the app's schema exports with the others from `authTables()`, to the tables the provider takes.

### The files it cannot write

The files below are scaffold-once: `copier update` writes them for a new app and never changes an app's own. Compare each with `template/` and make the edit.

- **The `(app)` layout, `src/app/(app)/layout.tsx`:** import `AssumeBanner` from `@/app/(auth)/assume-banner` and `AssumePicker` from `@/app/(auth)/assume-picker`. Put `<AssumeBanner />` first, above the `<header>` (wrap the layout in a fragment if it returns one element), and `<AssumePicker />` in the header, before the sign-out form:

  ```tsx
  <>
    <AssumeBanner />
    <header …>
      <span>Signed in as {user.email}</span>
      <div className="flex items-center gap-4">
        <AssumePicker />
        <form action={signOut}>…</form>
      </div>
    </header>
    <main>{children}</main>
  </>
  ```

  The banner shows whenever `session.acting` is set, so a layout without it leaves an acting admin with no sign of it and no way back. `AssumePicker` shows an admin the controls only where the settings allow them.
- **The sign-in page, `src/app/(auth)/sign-in/page.tsx`:** import `SignInWithoutMail` from `@/app/(auth)/sign-in-without-mail` and place `<SignInWithoutMail next={next} />` after the page's other forms, where `next` is the page's already-safe `safeNext(…)` value. It renders nothing where signing in without mail is off. Its refusal comes back to the page as `?failed=refused`: add a notice for it (the template says "That didn't sign you in. Check the email and the secret.") before the page's catch-all `failed` notice.
- **The connect routes, with `@wwchen/stack-connections`:** connecting an account while acting would store the admin's own account under the other person, so both routes refuse while `session.acting` is set. In `src/app/api/connections/[provider]/start/route.ts`, after reading the session and `next`, and before `connections.start`:

  ```ts
  if (session.acting) {
    const landing = new URL(next, env.APP_URL);
    landing.searchParams.set("connection", provider);
    landing.searchParams.set("result", "acting" satisfies ConnectResult);
    return Response.redirect(landing, 303);
  }
  ```

  In `…/callback/route.ts`, read the session first and, before `connections.callback`:

  ```ts
  const session = await auth.getSession(request.headers);
  if (session?.acting) {
    const landing = new URL("/", env.APP_URL);
    landing.searchParams.set("connection", (await ctx.params).provider);
    landing.searchParams.set("result", "acting" satisfies ConnectResult);
    return Response.redirect(landing, 303);
  }
  return connections.callback(request, session?.user.id ?? null);
  ```

  `ConnectResult` is imported from `@wwchen/stack-connections`, which gains the code `acting`; an app that shows a message per code adds one for it.

Any route handler of the app that writes on a GET, or does not use `auth.gate()`, is not covered by see-only impersonation: check `session.acting` there, as sign-in's agent rules say.

### In Vercel

Nothing is required. To sign in without mail on previews, which the default (`"secret"`) offers, set `PREVIEW_SIGN_IN_SECRET` for Preview (at least 32 characters, never for Production). Without it, signing in without mail stays off on previews, and `stack doctor` warns until the variable is set or `assume.signInWithoutMail.preview` is `false`. Set `assume` in `stack.config.ts` to turn a mode off in an environment.

### Order

Run the upgrade, then `stack db:upgrade`, then `stack sync`, as `copier update` does: the upgrade exports `assumeEvent` from the schema, which `stack db:upgrade` needs to generate the table, and `stack sync` writes `src/stack/settings.ts`, which `src/lib/auth.ts` now imports. Then make the edits above, and run `stack check`, `stack doctor` and `pnpm typecheck` before merging.

## 0.16: sign-up, where the app opens it

0.16 lets an app open sign-up with one option in `src/lib/auth.ts`: anyone then gets an account by opening a link mailed to their address, or with a Google address Google reports verified, and the mail that brings is counted and capped. It is described in [`@wwchen/stack-auth`'s README](../packages/auth/README.md#open-sign-up), and running an app with it in [the runbook](runbook.md#open-sign-up). An app stays invite-only unless it opens sign-up, so the upgrade has nothing to do: its codemod changes none of the app's own code, and the database does not change, because the counting table, `sign_up_limit`, exists only in an app whose schema exports it. `stack sync` rewrites sign-in's blocks in `AGENTS.md` and `CLAUDE.md`, whose first rule says where sign-in creates a user, whose last says what a session proves, and whose table lists `stack user:remove`, which removes a user from the command line in every app with sign-in. It also rewrites `.claude/rules/stack-database.md`, which says where sign-in creates a user and names `sign_up_limit` among sign-in's tables. `copier update` records `sign_up: false` in `.copier-answers.yml` for an app with sign-in. In every app, `/api/auth` answers 413 to a request body over 16 KiB; an email is at most 254 characters, for a sign-in link (400 past it, and "Enter a valid email address." on the sign-in page) and for `stack user:create` alike; and `safeNext` keeps a path of at most 2,048 characters, so a longer `?next=` returns to the fallback. No request the stack's own pages make comes near any of the three.

### Opening sign-up in an existing app

With sign-up open anyone can hold a session, so a session says who someone is and nothing about whether they were invited. Before the steps below, read every page, route handler and server action that asks only for a session (`auth.requireSession()`, `auth.getSession()`, `auth.gate()`): with sign-up open each one is anyone's. One that shows or changes more than the signed-in person's own rows asks for the role (`auth.requireAdmin()`, `auth.gate({ admin: true })`) or names the owner in its query.

1. **`src/db/schema.ts`:** add `signUpLimit` to the tables taken from `authTables()`:

   ```ts
   export const { appUser, session, account, verification, assumeEvent, signUpLimit } = authTables();
   ```

2. **`src/lib/auth.ts`:** import `signUpLimit` from `../db/schema.ts`, add it to `betterAuthProvider`'s `tables`, and pass `signUp: { open: true }`. The options' type requires the table with sign-up open, so typecheck fails until both are there:

   ```ts
   provider: betterAuthProvider({
     db,
     tables: { appUser, session, account, verification, assumeEvent, signUpLimit },
     baseURL: env.APP_URL,
     secret: env.BETTER_AUTH_SECRET,
     mailer,
     // Anyone may create an account, by emailed link or with Google.
     signUp: { open: true },
     …
   }),
   ```

3. **The migration:** run `pnpm db:generate add_sign_up_limit` and commit what it writes to `drizzle/`. It adds one table, and the build applies it before the code that counts serves.
4. **The sign-in page, `src/app/(auth)/sign-in/page.tsx`:** it is scaffold-once, so an app's own page is the one it was created with, and the page of an app created before 0.16 words itself for an invite-only app ("If this address can sign in here, a link is on its way."). Compare it with `template/` and make the four changes below. Each reads `auth.signUp`, so with sign-up closed the page says what it says in an invite-only app. In the page's component, read it once and pass `open` to `noticeFor`:

   ```tsx
   const { open } = auth.signUp;
   const paused = open && first(params.sent) === "1" && (await auth.signUp.paused());
   const notice = noticeFor(params, open);
   ```

   - **The line under the heading,** directly after the `<h1>`:

     ```tsx
     {open ? <p>New here? Enter your email and we'll set up your account.</p> : null}
     ```

   - **The paused notice,** after the notice's `<Banner>` and before the form. `paused()` is true once the day's count of sign-in links has reached `linksPerDay`, and stays true until the next UTC day. It is a query, so the page asks it only after a request for a link (`sent=1`): a visit that asked for nothing reads no database, and the notice shows to anyone who has just asked, whatever their address:

     ```tsx
     {paused ? (
       <Banner status="info">
         New accounts by email are paused until tomorrow. If you already have an account, sign in
         as usual.
       </Banner>
     ) : null}
     ```

   - **The answer after a request:** `noticeFor` takes `open: boolean` as its second argument, and answers `sent=1` with sign-up open before its existing `sent=1` notice:

     ```tsx
     if (first(params.sent) === "1" && open) {
       return {
         status: "success",
         text: "Check your email for a link. If none arrives in a few minutes, try again later.",
       };
     }
     ```

   - **The sentence for a Google address that is not verified,** in an app with Google sign-in: Better Auth refuses it with `email_not_verified` for an address with no account and `account_not_linked` for a member's. In `noticeFor`, before the notice for `signup_disabled` and `account_not_linked`:

     ```tsx
     if (open && (error === "email_not_verified" || error === "account_not_linked")) {
       return {
         status: "error",
         text: "Google has not verified this email address. Use an emailed link instead.",
       };
     }
     ```

5. **The app's own test, `tests/integration/routes.test.ts`:** it is scaffold-once too, so in every app that opens sign-up after it was created, whatever its version, it holds `answers an unknown address with ok, sends nothing and creates no user`, which fails once sign-up is open: an address with no account is then mailed a link. Replace that test with the template's, and clear `schema.signUpLimit` in the file's `afterEach` in `describe("the sign-in action")`, so one test's counts do not hold back another's mail (drop `existsSync` from the `node:fs` import if nothing else uses it):

   ```ts
   afterEach(async () => {
     await database.db.delete(schema.appUser);
     await database.db.delete(schema.signUpLimit);
   });
   ```

   ```ts
   it("mails an address with no account one link, and creates no user until it is opened", async () => {
     const { sink, actions, auth } = await load();

     expect(await submit(() => actions.requestMagicLink(form("nobody@example.com")))).toBe(
       `redirect:${auth.signInPath}?sent=1&next=%2F`,
     );
     expect(readFileSync(sink, "utf8").trim().split("\n")).toHaveLength(1);
     expect(await database.db.select().from(schema.appUser)).toEqual([]);
   });
   ```

Opening sign-up also means setting its answer to true in `.copier-answers.yml` (`sign_up: true`), as the runbook says of a package's answer when the app drops the package.

Before deploying, read the runbook's "Open sign-up": set `linksPerDay` below the mail plan's daily quota, and make sure the app's tests sign no one address in by mailed link more often than `linksPerAddress` (default 3) in a link's lifetime: past it, that address is mailed nothing.

## 0.17: settings that reach the running app

**An app that passes `withStack` the option `cspConnectSrc`, or sets a `Content-Security-Policy` itself, has an edit to make by hand.** The policy is the stack's alone, and an app adds the origins it needs to it in `stack.config.ts`. `withStack` no longer takes `cspConnectSrc`: its origins go in `coreSettings({ allowedOrigins: { connect: […] } })`. An origin left out is refused in production and on previews, whatever the app allowed before. Which file holds the origins decides what says so.

**In a file the stack writes, only the upgrade does, and the PR can be green before anyone acts on its line.** `stack sync` writes over what an app added to `next.config.ts` or, in an app with sign-in, to `src/proxy.ts`, and it runs in the same `copier update`; typecheck and `stack check` then pass. The upgrade runs before it and leaves a line for `cspConnectSrc` in `next.config.ts` and for a `Content-Security-Policy` in either file (both are below, under "The lines it leaves to change by hand"). By the time you read the line the origins are out of the file: take them from the PR's diff of it. The upgrade reads those two files alone: options or headers they import from another file get no line, so move those origins too. A policy added to any other file that `stack.files.json` lists goes with no line, though `stack check` in an app on 0.11 or later already calls that file stale before the upgrade. A file without the stack's mark, in an app from before 0.11, is left alone, and the upgrade prints `<file>:1: stack sync writes this file: move your code out of it or delete it, then run stack sync`: take the origins with you.

**In a file of the app's own, CI fails until the policy is moved,** and the message names the file and says where the origins go:

- **the build, and `pnpm dev`,** for a policy in `next.config.app.ts`'s `headers()`;
- **`stack check`,** for one in `vercel.json`'s `headers`, or for the header's name as a string in the app's own source under `src/`: a route handler, a page's `<meta httpEquiv>`, or a request hook of the app's own (`src/middleware.ts`, or `src/proxy.ts` in an app without sign-in).

Move the origins in three steps:

1. **List them in `stack.config.ts`,** by kind (`img-src` is `images`, `script-src` `scripts`, `connect-src` `connect`, …; the table is in [`@wwchen/stack`'s README](../packages/stack/README.md#other-origins)), and run `pnpm exec stack sync`. `coreSettings` is imported from `@wwchen/stack`, beside `defineStack`, and goes in the `settings` list; an app with sign-in made before 0.17 has neither the import nor the entry, and its file then reads as below. Add the two to the file rather than paste this one over it: `authSettings` keeps whatever it already holds (`publicPaths`, `assume`), which decides the pages anyone may see and who may act as whom. Leave out what the stack's policy already allows: the app's own origin, inline scripts and styles, and `data:` images. List an origin under `scripts` only if you trust every script it serves: any of them runs in the app with the rights of the person on the page.

   ```ts
   import { coreSettings, defineStack } from "@wwchen/stack";
   import { authSettings } from "@wwchen/stack-auth/stack";

   export default defineStack({
     settings: [
       coreSettings({
         allowedOrigins: {
           images: ["https://images.example.com"],
           frames: ["https://player.example.com"],
         },
       }),
       authSettings({ auth: () => import("./src/lib/auth.ts").then((m) => m.auth) }),
     ],
   });
   ```

2. **Delete the header** from the file that sets it, unless `stack sync` has written over it.
3. **Open the pages on the PR's preview,** or locally after `pnpm build && pnpm start`. `pnpm dev` sends no policy, so a page that works there may still be missing an origin; the browser's console names what the policy refused. On a preview the console also names Vercel's toolbar, which loads from `https://vercel.live`; it is not the app's, so leave it out.

An entry is an exact origin, so a wildcard host, a whole scheme (`https:`, `blob:`) and a stricter policy for one route have no setting: ask for them upstream. An app that reports without refusing keeps its `Content-Security-Policy-Report-Only`.

Every other app has nothing to do by hand unless the upgrade leaves it a line, below. 0.17 lets an app list the other origins its pages load from, `coreSettings({ allowedOrigins })`, and choose the sign-in page's address, `authSettings({ signInPath })`. `stack sync` writes what the running app needs of `stack.config.ts` into one generated module, `src/stack/settings.ts`, which `next.config.ts` imports, and with sign-in `src/proxy.ts` and the app's `src/lib/auth.ts`. With neither set, the policy and the address are 0.16's. No table and no environment variable changes. The codemod runs in each app's upgrade PR: Copier's task runs `@wwchen/stack-upgrade@0.17.0`, which makes the edits below and leaves a list of what it could not.

### What the upgrade rewrites

- **`stack.config.ts`:** an app that has none gets the template's: `coreSettings({ allowedOrigins: {} })` and, with sign-in, `authSettings({ auth: … })`. One the app has is left as it is, and needs no edit: `coreSettings` is optional.
- **`src/lib/auth.ts`:** `createAuth` takes `config: authConfig`, imported from `../stack/settings.ts`, in place of the `assume` it took from the stack's `src/lib/assume.ts`, or added where a call has neither. The stack's own comment on `assume` becomes the template's on `config`; a comment of the app's own stays.

`stack sync` then writes `src/stack/settings.ts`, `next.config.ts` and `src/proxy.ts`, and deletes the `src/lib/assume.ts` it wrote. A file of the app's own at that path, one `stack.files.json` does not record, stays, with what imports it.

### The lines it leaves to change by hand

Each line reads `<file>:<line>: <what to change by hand>`, listed in the PR's description. Typecheck fails until each is done, except for the first two, which nothing else reports, and a test's mock, under the last one. Among them:

- ``next.config.ts:<line>: stack sync writes over this file: list the origins in `cspConnectSrc` under `connect` in coreSettings({ allowedOrigins }) in stack.config.ts``: the app passed `withStack` origins of its own. The line is counted in the file as it was before `stack sync` wrote it, so read them in the PR's diff, and list them as step 1 above shows: `coreSettings({ allowedOrigins: { connect: ["https://api.example.com"] } })`.
- `<file>:<line>: stack sync writes over this file, and the Content-Security-Policy in it goes: list its origins in coreSettings({ allowedOrigins }) in stack.config.ts`: `next.config.ts`, or sign-in's `src/proxy.ts`, set a policy of the app's own. Take its origins from the PR's diff in the same way, each under its directive's kind.
- ``createAuth's assume is not the settings `stack sync` wrote: …``: the app passes an `assume` of its own. Move it to `authSettings({ assume })` in `stack.config.ts`, run `stack sync`, and pass `config: authConfig` in its place. Passing `config` alone puts the defaults in force, with which an admin may write as anyone on a preview and read as anyone in production. A call in a test means its own values, so they stay in the test: pass `config: { ...authConfig, assume }`, with `authConfig` from `src/stack/settings.ts`, which takes any `assume` that 0.16's `createAuth` took.
- `createAuth's options are not an object the upgrade can read: …`: the options are a variable from elsewhere, a call's result, or hold a spread that may carry an `assume`. Move an `assume` in them to `stack.config.ts` in the same way, then pass `config: authConfig`.
- ``pass createAuth `config: authConfig`, …``: the options are laid out in a way the upgrade does not add to.
- ``the file already names something `authConfig`; …``: import the settings under another name (`import { authConfig as signInConfig } from "../stack/settings.ts"`) and pass `config: signInConfig`.
- ``src/lib/assume.ts goes: take `authConfig.assume` from "../stack/settings.ts"``: other code imports the file `stack sync` deletes. A test's mock of it (`vi.mock("@/lib/assume", …)`) gets the line too, and moves to `@/stack/settings`, giving `authConfig` whole, with the test's `assume` in it. Left as it is, it passes typecheck and does not reach the auth object, so the test runs with the app's real settings.

### Setting the sign-in page's address in an app made before 0.17

`signInPath` is optional, and everything the stack writes follows it. Some of the app's own files, which neither the upgrade nor `copier update` changes, write `/sign-in` out. In this order:

1. **Remove the app's own redirect from the address to `/sign-in`,** where it has one (in `next.config.app.ts`'s `redirects()` or `vercel.json`): the stack sends `/sign-in` to the address, so with both the two loop and no one can sign in. Where that redirect was permanent (`permanent: true`, or a `vercel.json` redirect that does not say `permanent: false`), choose another address: a browser that followed it may keep it, and loops however the app is changed.
2. **Set it and run `stack sync`:** `authSettings({ auth: …, signInPath: "/login" })`. The page's file stays `src/app/(auth)/sign-in/page.tsx`; a page of the app's own at the address is hidden by it, so move what it needs into the sign-in page's file first, then remove it.
3. **Take the address from `auth.signInPath` wherever the app's code or tests write `/sign-in` out.** A link to `/sign-in` still arrives, through one more redirect, but a test that compares the address fails. A server action of the app's own that redirects to `/sign-in` takes the address from `auth.signInPath` too: left as it is, with JavaScript on, it shows the sign-in page with `/sign-in` still in the address bar, and on a production build over plain `http` the form sent from there fails. In an app as the template wrote it:
   - `src/app/api/connections/[provider]/start/route.ts`, with `@wwchen/stack-connections`: `new URL(auth.signInPath, env.APP_URL)`;
   - `tests/integration/routes.test.ts`: `` `redirect:${auth.signInPath}?sent=1&next=%2F` ``, with `auth` among what `load()` gives (`const { sink, actions, auth } = await load();`);
   - `tests/integration/connections.test.ts`: import `authConfig` from `@/stack/settings`, give the mocked `auth` a `signInPath: authConfig.signInPath`, and expect that path in place of `"/sign-in"`.

What an address may be is in [`@wwchen/stack-auth`'s README](../packages/auth/README.md#the-sign-in-pages-address-and-the-pages-anyone-may-see).

### Order

Run the upgrade, then `stack sync`, as `copier update` does: the upgrade writes the `stack.config.ts` that `stack sync` reads, and `stack sync` writes the `src/stack/settings.ts` that `src/lib/auth.ts` now imports. Then move a policy of the app's own, work through the lines above, the origins `stack sync` wrote over among them, and run `pnpm build`, `pnpm typecheck` and `stack check` before merging. After any later change to `stack.config.ts`, run `stack sync` again: `stack check` fails until you do.
