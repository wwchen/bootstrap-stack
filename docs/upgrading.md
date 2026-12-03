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

Auth and mail moved out of `@wwchen/stack` into their own packages, and sign-in limits now count in a fifth auth table, `rate_limit`, so a limit holds across server instances. The old paths (`@wwchen/stack/auth`, `/auth/better-auth`, `/auth/proxy`, `/mail`) still work in this release, deprecated; a later release removes them.

**Before the upgrade, so it installs on release day.** pnpm holds back a version for a day after it is published, unless `pnpm-workspace.yaml` exempts it by name. A new app's file exempts all three packages, but an existing app's is scaffold-once, so `copier update` never adds the two new names. From this release on, `stack migrate-suite` keeps the list current: it adds `@wwchen/stack` and every `@wwchen/stack-*` package the app depends on to `minimumReleaseAgeExclude` where the list does not exempt them yet (or adds the key where only `minimumReleaseAge` is set). The upgrade to this release itself still needs one edit by hand, because the workflow installs the new packages before any of this release's code runs. Add the two new names under `@wwchen/stack` in the app's `minimumReleaseAgeExclude`, leaving its other entries as they are, or the upgrade PR's install is held until the packages are a day old. A file from the template then reads:

```yaml
minimumReleaseAgeExclude:
  - "@wwchen/stack"
  - "@wwchen/stack-auth"
  - "@wwchen/stack-notify"
  - "@lew-ds/*"
```

The upgrade PR does the rest by itself. The Copier task `stack migrate-suite` adds both packages to `package.json` at the stack's version and to `minimumReleaseAgeExclude`, moves every import of an old path to the new package, and, where `src/db/schema.ts` and `src/lib/auth.ts` have the template's shape, exports `rateLimit` from `authTables()` and passes it to `betterAuthProvider`. Then `stack db:upgrade` generates the `rate_limit` table's migration. On an app already moved, `migrate-suite` says `nothing to change`.

When `migrate-suite` prints lines to add, that file is not the template's shape and only its imports moved. Make it read as the printed lines say, then run `pnpm exec stack db:upgrade` and commit the migration it generates.

**An app that passes `authTables()` whole to `betterAuthProvider`**, or spreads its result into `tables`, gets the `rate_limit` table in its provider as soon as it upgrades. Without an export of `rateLimit` in `src/db/schema.ts`, `db:upgrade` generates nothing and `stack db:check` stays green, because the schema and `drizzle/` agree, while every sign-in answers `unavailable`, because the provider uses a table the database does not have. So when `migrate-suite` finds that shape and cannot add the export itself, it makes every other change, prints the line for `src/db/schema.ts` (the template's is `export const { appUser, session, account, verification, rateLimit } = authTables();`) and exits non-zero, which fails the Copier task and the upgrade run instead of opening a green PR. Then upgrade by hand (the steps above), but never commit the tree a failed Copier task leaves: Copier runs its tasks before it puts back the app's own changes to the template's files, and it has already recorded the new version in `.copier-answers.yml`, so committing it loses those changes for good. Discard it (`git reset --hard && git clean -fd` back to the bump commit), run the same `copier update` with `--skip-tasks`, then the tasks by hand: `pnpm install`, `pnpm exec stack migrate-suite --expect "$version"` (it refuses again and makes its other changes), add the printed line to `src/db/schema.ts`, run `migrate-suite` again (it says `nothing to change`), then `pnpm exec stack db:upgrade` and `pnpm exec stack sync-blocks`, and commit the migration `db:upgrade` generates with the rest.

Deploy the migration with the upgrade: an app whose `betterAuthProvider` gets the `rate_limit` table answers every sign-in with `unavailable` until the table is migrated. An app whose auth does not get the table keeps counting in memory and logs a warning.
