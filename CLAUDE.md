# bootstrap-stack

The public upstream of `@wwchen/stack` and its Copier template. Apps are built on it downstream, in their own repositories.

## Rules

- Never name or describe a downstream app anywhere in this repository or on its GitHub: code, comments, tests and fixtures, docs, CHANGELOG, commit messages, PR titles and descriptions, PR comments, release notes. Describe the need generically ("an app that connects a third-party account", "an existing app moving onto the stack"); app-specific notes belong in the app's own repository.
- Work on a branch and open a pull request. Never push to `main` and never merge a pull request: the owner merges.
- PR titles are conventional commits (`fix(scope): …`, `feat(scope): …`): pull requests are squash-merged, and release-please reads only the squash commit's subject.
- Commits: a conventional subject and at most a one-line body. PR descriptions: a few bullets of what changed and what the person merging must know.
- Rule 9 of the apps' code rules (`packages/stack/blocks/CLAUDE.md`: describe what is, never what was) applies to this repository too.
- Never hard-wrap prose (comments, Markdown, commit messages, PR descriptions): one line per paragraph or list item. `pnpm lint` checks comments and Markdown; `node scripts/check-wraps.mjs --fix` joins wrapped lines.
- To publish an existing release tag again, run the release workflow by hand with its `tag` input. Never re-run an old release run: it builds that run's commit.

## Gate

After `pnpm example` (Copier on `PATH`: it renders the template into `examples/basic` and `examples/minimal`), `pnpm lint`, `pnpm typecheck` and `pnpm test` pass before a pull request is opened.
