# @wwchen/stack-upgrade

Moves an app on `@wwchen/stack` onto a release. Its version is the stack's: `@wwchen/stack-upgrade@X` moves an app onto stack `X`. Copier's task runs it on `copier update`, after the install; by hand, in the app's root:

```sh
pnpm dlx @wwchen/stack-upgrade@<version>
```

It is never installed in the app, and it depends on no `@wwchen/stack*` package: it reads the stack's version from the app's `node_modules/@wwchen/stack/package.json` and refuses (exit 1) unless that is its own version.

What it does, each step a no-op on an app already moved:

- Adds `@wwchen/stack-auth`, `@wwchen/stack-infra` and `@wwchen/stack-notify` to `dependencies`, at the stack's spec, and exempts them and the upgrade itself from pnpm's release-age hold in `pnpm-workspace.yaml`.
- Moves imports off the paths the suite's packages took over.
- Writes `stack.config.ts` when the app has none, composing `infra()`, `notify()` and auth's commands.
- Moves the app's env (`defineEnv` over `stackEnvSchema`, or `stackEnv()`) onto the packages' env fragments, `apiHandler`'s `auth` and `admin` onto a gate, `healthRoute`'s `db` onto `databaseCheck`, gives Vitest auth's test secret, and imports `safeNext` and `clientIp` from `@wwchen/stack/http`.
- Writes every file, then installs, so the next `stack` command can load `stack.config.ts`.

Every edit reads the TypeScript syntax tree and is a splice at a node's position; each file it rewrites is then formatted with the app's Biome, when the app has one, and all of it is worked out before any file is written. A shape it cannot rewrite is printed as `<file>:<line>: <what to change by hand>`, its line counted in the file as written (a line it cannot find again after Biome is given as counted before formatting, and says so), and left as it is, with exit 0; a file with merge-conflict markers, or one that does not parse, is listed and left. A string that names one of the stack's old paths is printed on every run while it is there; a mock or other whole-module form that may break with a move is printed on a run that changes the app; on an app already moved, a line is printed only for something still left to change. When Biome fails on a file, the line names it with the first lines Biome said. With `STACK_UPGRADE_TODO_FILE` set, those lines are also written to that file, which the copier-update workflow lists in its pull request.

What each release's upgrade rewrites, and what to do with the lines it leaves, is in `docs/upgrading.md` in [wwchen/bootstrap-stack](https://github.com/wwchen/bootstrap-stack).
