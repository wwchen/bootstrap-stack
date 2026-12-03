# Upgrading an app

A stack release (`vX.Y.Z`) moves four things together: the `@wwchen/stack` package, the exact versions of its peers (`next`, `react`, `react-dom`, `drizzle-orm`, the lew-ds packages), the shared CI workflow (`app-ci.yml@vX.Y.Z`) and the Copier template's files. CI runs `stack sync-blocks --check` and the template's tests against the package, so an app takes all four in **one PR per release**, opened by its `copier-update` workflow.

1. **Let `copier-update` open the PR.** Weekly (Monday 06:00 UTC), or now from the Actions tab (`workflow_dispatch`, optionally with a `version`), it moves the app to the latest release:
   - sets `@wwchen/stack` in `package.json` to the exact version, and the stack's peers to the exact versions that release names;
   - points `.github/workflows/ci.yml` at `app-ci.yml@vX.Y.Z`;
   - runs `pnpm install`, then `copier update --vcs-ref vX.Y.Z`, then `stack sync-blocks`;
   - commits and opens `stack/vX.Y.Z`.
2. **Review and merge it** once CI is green. Read the release notes for anything to do by hand. Stack-owned files change; scaffold-once files (including `vercel.json`, `src/lib/*.ts`, `src/app/globals.css`, `package.json` beyond the versions above) never do. If Copier could not merge a change it leaves `.rej` files or conflict markers: the PR is opened as a **draft**, the workflow run fails and lists the files. Resolve them on the branch, then mark it ready. A later run never overwrites your commits: while the branch holds any commit it did not make, it leaves the branch alone and says so on the PR (delete the branch to have it rebuilt).

**Releasing the stack:** a release that drops or contracts something an earlier release stopped using sets `"stack": { "requiresDeployed": "X.Y.Z" }` in `packages/stack/package.json`, naming the release that must already be deployed. An app's `copier-update` reads it from the release it is about to take; when the app's `@wwchen/stack` is older than `X.Y.Z`, it takes `X.Y.Z` instead and says so on the PR, and the later release follows on the next run. An app already on `X.Y.Z` or newer, or on a version that is not a plain `X.Y.Z`, is not stopped. The workflow an app runs is the copy from its previous upgrade, so the field only works once the release that adds it is out before any release that sets it.

Renovate does not touch `@wwchen/stack`, its peers, or the stack-owned workflows (`ci.yml`, `copier-update.yml`, action SHAs included): only this PR moves them, so the package, the workflow and the template are never on different versions. Renovate keeps the app's other dependencies.

If a release adds an environment variable, it appears in the `.env.example` block: set it in Vercel (Production, and Preview with a preview-only value) before deploying.

If a release adds a scaffold-once file the app does not have yet, `copier update` writes it, but what it needs in `package.json` or `tsconfig.json` is a step by hand. Storybook is one: see the runbook's "Storybook previews: a second Vercel project".

To upgrade by hand instead, do the same steps in the same order on a clean branch:

```sh
version=X.Y.Z
# package.json: "@wwchen/stack": "X.Y.Z" and the peers from `npm view @wwchen/stack@$version peerDependencies`
# .github/workflows/ci.yml: app-ci.yml@vX.Y.Z
pnpm install && git commit -am "chore: bump @wwchen/stack to $version"
uvx --from copier==9.19.1 copier update --trust --defaults --vcs-ref "v$version" --data "stack_version=$version"
pnpm exec stack sync-blocks
```
