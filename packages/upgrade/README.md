# @wwchen/stack-upgrade

Moves an app on `@wwchen/stack` onto a release. Its version is the stack's: `@wwchen/stack-upgrade@X` moves an app onto stack `X`. Copier's task runs it on `copier update`, after the install; by hand, in the app's root:

```sh
pnpm dlx @wwchen/stack-upgrade@<version>
```

It is never installed in the app, and it depends on no `@wwchen/stack*` package: it reads the stack's version from the app's `node_modules/@wwchen/stack/package.json` and refuses (exit 1) unless that is its own version.

What it does, each step a no-op on an app already moved:

- Adds `@wwchen/stack-auth`, `@wwchen/stack-infra` and `@wwchen/stack-notify` to `dependencies`, at the stack's spec, and exempts every package of the stack, the upgrade among them, from pnpm's release-age hold with one pattern in `pnpm-workspace.yaml`'s `minimumReleaseAgeExclude`, `"@wwchen/*"`, in place of the list's `@wwchen/` entries.
- Moves imports off the paths the suite's packages took over.
- Moves the app's env (`defineEnv` over `stackEnvSchema`, or `stackEnv()`) onto the packages' env fragments, removing a plain string field of the app's own that a fragment defines, `apiHandler`'s `auth` and `admin` onto a gate, `healthRoute`'s `db` onto `databaseCheck`, gives Vitest auth's test secret, and imports `safeNext` and `clientIp` from `@wwchen/stack/http`.
- Adds `@wwchen/stack-db` when the app uses the database (it imports 0.10's database paths, has a `drizzle.config.ts`, or lists `@wwchen/stack-auth`), and moves those imports onto it.
- Gives every app a `stack.config.ts` that holds only settings: 0.10's `defineStack({ packages })` becomes `defineStack({ settings })`, and an app that has none gets the template's, with the core's settings and, where the app lists sign-in, auth's. A `stack.config.ts` from 0.11 on is the app's own and is left as it is.
- Moves the env's `fragments` and `vitest.config.ts` onto the generated `src/stack/env.ts`, drops `authTestEnv` and 0.10's isolate setup file, and drops `ALLOW_REMOTE_DATABASE` and `ENV_FILE` from the app's own schema.
- Records in `stack.files.json` the files the packages own that carry the stack's `Owned by` mark, so `stack sync` writes them; any other file at an owned path is a line to do by hand.
- Writes `stack sync` for `stack sync-blocks` in `package.json`'s scripts.
- Points out a test that mocks `@/lib/db` where it loads the health route, which reads the database only through `@/stack/health`'s checks, so the mock proves nothing.
- Adds `@wwchen/stack-fe` to every app and moves the UI's imports onto it, in TypeScript and in the `@import` rules of the app's stylesheets; adds `@wwchen/stack-fe/configs/biome.json` after the core's config in a `biome.json` that extends it (or a `biome.jsonc`, where the app has no `biome.json`); and records fe's Storybook config (`.storybook/main.ts`, by the stack's mark) and the Storybook preview's `storybook-deploy/vercel.json` (by its fields, which are the template's but for `ignoreCommand`), so `stack sync` writes them.
- Adds `@wwchen/stack-connections` when the app uses connected accounts (a file refers to `@wwchen/stack/connections`, or names `TOKEN_ENCRYPTION_KEY` on an app from before 0.10, which lists no `@wwchen/stack-infra`), moves `@wwchen/stack/connections` and its `/env` subpath onto it, and drops `connectionsEnv` from a `defineEnv` list that spreads the generated `fragments`, which carries it. It refuses (exit 1, before any file is written) an app that gets the package without `@wwchen/stack-db`.
- Adds sign-in's `assumeEvent` table, the record of admins acting as users, to the names the app's schema takes from `authTables()` and to `betterAuthProvider`'s `tables` where that object lists the four tables by name.
- Passes `createAuth` sign-in's settings as `config: authConfig`, imported relative to the file from `src/stack/settings.ts`, which `stack sync` writes: in place of the `assume` it took from the stack's `src/lib/assume.ts`, or added where a call has neither. An `assume` of the app's own, options it cannot read, and any other import of the stack's `src/lib/assume.ts`, which `stack sync` deletes, are lines to do by hand. A `src/lib/assume.ts` of the app's own, one that is there and that `stack.files.json` does not record, is left alone.
- Points out the origins an app added to the `Content-Security-Policy` in a file `stack sync` writes over, which drops them with everything still passing: `withStack`'s option `cspConnectSrc` in `next.config.ts`, and the header in it or in sign-in's `src/proxy.ts`. Each file gets one line for each, which names the setting they go in, `coreSettings({ allowedOrigins })`; the files are left to `stack sync`.
- Writes every file, then installs, so the next `stack` command can load `stack.config.ts`.

Every edit reads the syntax tree TypeScript's parser gives it (of a TypeScript file, or of `biome.json`) and is a splice at a node's position, but for a stylesheet's `@import` rules, which it reads with the stylesheet's comments blanked out; each file it rewrites is then formatted with the app's Biome, when the app has one, and all of it is worked out before any file is written. A shape it cannot rewrite is printed as `<file>:<line>: <what to change by hand>`, its line counted in the file as written (a line it cannot find again after Biome is given as counted before formatting, and says so), and left as it is, with exit 0; a file with merge-conflict markers, or one that does not parse, is listed and left. A string that names one of the stack's old paths is printed on every run while it is there; a mock or other whole-module form that may break with a move is printed on a run that changes the app; on an app already moved, a line is printed only for something still left to change. When Biome fails on a file, the line names it with the first lines Biome said. With `STACK_UPGRADE_TODO_FILE` set, those lines are also written to that file, which the copier-update workflow lists in its pull request.

What each release's upgrade rewrites, and what to do with the lines it leaves, is in `docs/upgrading.md` in [wwchen/bootstrap-stack](https://github.com/wwchen/bootstrap-stack).
