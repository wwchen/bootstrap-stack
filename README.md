# bootstrap-stack

A shared stack for small apps: Next.js 16, Neon Postgres, Better Auth (magic links), Resend, and lew-ds, shipped as two things that move together under one version:

- **`@wwchen/stack`** (`packages/stack`): the npm package. Env validation, the database client and migrations check, test databases (PGlite, or Postgres through `TEST_DATABASE_URL`), the auth module, mail, the Next.js integration, the lew-ds wiring, shared tool configs, and the `stack` CLI.
- **A Copier template** (`template/`, with `copier.yml` at the repository root): a new app, ready to deploy, with a Storybook (built in CI, and deployable as a second Vercel project), plus the CI, Renovate and `copier update` workflows that keep it current.

`examples/basic` is the template rendered once. This repository's CI regenerates it and fails if it differs, so the template cannot drift from a working app.

## Start an app

```sh
uvx --from copier==9.19.1 copier copy --trust gh:wwchen/bootstrap-stack my-app
cd my-app
```

Copier asks for the app's name, whether to offer Google sign-in, and whether to add a scheduled-job route, then runs `git init` (on `main`, unless the folder is already in a repository), installs dependencies and writes the stack blocks (the template's tasks, which is why it needs `--trust`). Then follow `docs/runbook.md` to create the Neon project, seed it, and wire Vercel.

## Keep an app current

A release publishes the package, tags `vX.Y.Z`, and moves the template and the shared CI workflow to that tag. Each app's weekly `copier-update` workflow then opens one PR with the whole upgrade: the package and its peers, the workflow ref, `copier update` and `stack sync-blocks`. Renovate keeps the app's other dependencies. See `docs/upgrading.md`.

## Work on this repository

```sh
pnpm install
pnpm lint && pnpm -r build && pnpm typecheck && pnpm test
node scripts/check-example.mjs   # needs Copier: `uv` or `copier` on PATH
```

Commits follow conventional-commit style: release-please reads them to choose the next version.

Prose is never hard-wrapped: each paragraph or list item in a comment or a Markdown file is one line. `pnpm lint` fails on a wrapped one, and `node scripts/check-wraps.mjs --fix` joins it.

To move a pinned version (a dependency or peer of the stack: `next`, `react`, the lew-ds packages, …), edit it in `packages/stack/package.json` only, then run `pnpm sync-pins`: it writes the version into the template and the example and updates the lockfile. The toolchain test fails while they disagree.

| Path | What it is |
|---|---|
| `packages/stack` | `@wwchen/stack`, built with `tsc` |
| `template/`, `copier.yml` | the Copier template |
| `examples/basic` | the template, rendered and tested |
| `.github/workflows/app-ci.yml` | the CI apps call (`ci-passed` is the one required check) |
| `docs/` | `runbook.md` (setting up and running an app) and `upgrading.md` |

## Release

One version covers the package, template and workflow. Merge the release-please PR on `main`: it tags `vX.Y.Z` and the release workflow publishes to npm with provenance. The first publish is manual; see the runbook.
