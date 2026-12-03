# Upgrading an app

A stack release (`vX.Y.Z`) moves four things together: the `@wwchen/stack` package, the exact versions of its peers (`next`, `react`, `react-dom`, `drizzle-orm`, the lew-ds packages), the shared CI workflow (`app-ci.yml@vX.Y.Z`) and the Copier template's files. CI runs `stack sync-blocks --check` and the template's tests against the package, so an app takes all four in **one PR per release**, opened by its `copier-update` workflow.

1. **Let `copier-update` open the PR.** Weekly (Monday 06:00 UTC), or now from the Actions tab (`workflow_dispatch`, optionally with a `version`), it moves the app to the latest release:
   - sets `@wwchen/stack` in `package.json` to the exact version, with the suite's other packages the app has (`@wwchen/stack-auth`, `@wwchen/stack-notify`), and the stack's peers to the exact versions that release names;
   - points `.github/workflows/ci.yml` at `app-ci.yml@vX.Y.Z`;
   - runs `pnpm install`, then `copier update --vcs-ref vX.Y.Z` (whose tasks run `stack migrate-suite` and `stack db:upgrade`, below), then `stack sync-blocks`;
   - commits and opens `stack/vX.Y.Z`.
2. **Review and merge it** once CI is green. Read the release notes for anything to do by hand. Stack-owned files change; scaffold-once files (including `vercel.json`, `src/lib/*.ts`, `src/app/globals.css`, `package.json` beyond the versions above) never do. If Copier could not merge a change it leaves `.rej` files or conflict markers: the PR is opened as a **draft**, the workflow run fails and lists the files. Resolve them on the branch, then mark it ready. A later run never overwrites your commits: while the branch holds any commit it did not make, it leaves the branch alone and says so on the PR (delete the branch to have it rebuilt).

**Releasing the stack:** a release that drops or contracts something an earlier release stopped using sets `"stack": { "requiresDeployed": "X.Y.Z" }` in `packages/stack/package.json`, naming the release that must already be deployed. An app's `copier-update` reads it from the release it is about to take; when the app's `@wwchen/stack` is older than `X.Y.Z`, it takes `X.Y.Z` instead and says so on the PR, and the later release follows on the next run. An app already on `X.Y.Z` or newer, or on a version that is not a plain `X.Y.Z`, is not stopped. The workflow an app runs is the copy from its previous upgrade, so the field only works once the release that adds it is out before any release that sets it.

Renovate does not touch `@wwchen/stack`, the suite's other packages, its peers, or the stack-owned workflows (`ci.yml`, `copier-update.yml`, action SHAs included): only this PR moves them, so the package, the workflow and the template are never on different versions. Renovate keeps the app's other dependencies.

If a release adds an environment variable, it appears in the `.env.example` block: set it in Vercel (Production, and Preview with a preview-only value) before deploying.

If a release adds a scaffold-once file the app does not have yet, `copier update` writes it, but what it needs in `package.json` or `tsconfig.json` is a step by hand. Storybook is one: see the runbook's "Storybook previews: a second Vercel project".

To upgrade by hand instead, do the same steps in the same order on a clean branch:

```sh
version=X.Y.Z
# package.json: "@wwchen/stack": "X.Y.Z", the same for any @wwchen/stack-* package, and the peers from `npm view @wwchen/stack@$version peerDependencies`
# .github/workflows/ci.yml: app-ci.yml@vX.Y.Z
pnpm install && git commit -am "chore: bump @wwchen/stack to $version"
uvx --from copier==9.19.1 copier update --trust --defaults --vcs-ref "v$version" --data "stack_version=$version"
pnpm exec stack sync-blocks
```

## A change to the stack's tables

An app's `drizzle/` is its own migration history: `copier update` never writes into it. When a release changes a table the stack owns, the Copier task `stack db:upgrade` generates the migration into `drizzle/` as `stack_<version>`, and it lands in the upgrade PR; review it there. App CI runs `stack db:check`, which fails while `src/db/schema.ts` has a change `drizzle/` has no migration for. The Vercel build applies the migration before the new code serves, so merge it with the upgrade, never after.

**Releasing the stack:** a release that changes a package's tables says so under a **Database** heading in its release notes, naming the tables and what changed, so an app's owner knows the upgrade PR carries a migration to review. release-please writes the notes from commit subjects only, so the owner adds the heading to the release-please PR before merging it.

## Moving onto `@wwchen/stack-auth` and `@wwchen/stack-notify`

Auth and mail moved out of `@wwchen/stack` into their own packages in 0.7. The old paths (`@wwchen/stack/auth`, `/auth/better-auth`, `/auth/proxy`, `/mail`) were deprecated in 0.7 and are gone from 0.8.

**Before the upgrade, so it installs on release day.** pnpm holds back a version for a day after it is published, unless `pnpm-workspace.yaml` exempts it by name. A new app's file exempts all three packages, but an existing app's is scaffold-once, so `copier update` never adds the two new names. From this release on, `stack migrate-suite` keeps the list current: it adds `@wwchen/stack` and every `@wwchen/stack-*` package the app depends on to `minimumReleaseAgeExclude` where the list does not exempt them yet (or adds the key where only `minimumReleaseAge` is set). The upgrade to this release itself still needs one edit by hand, because the workflow installs the new packages before any of this release's code runs. Add the two new names under `@wwchen/stack` in the app's `minimumReleaseAgeExclude`, leaving its other entries as they are, or the upgrade PR's install is held until the packages are a day old. A file from the template then reads:

```yaml
minimumReleaseAgeExclude:
  - "@wwchen/stack"
  - "@wwchen/stack-auth"
  - "@wwchen/stack-notify"
  - "@lew-ds/*"
```

The upgrade PR does the rest by itself. The Copier task `stack migrate-suite` adds both packages to `package.json` at the stack's version and to `minimumReleaseAgeExclude`, and moves every import of an old path to the new package. On an app already moved, it says `nothing to change`.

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
