# The stack as a suite of packages

Date: 2026-12-03 · Status: proposed

A new app takes the required packages and picks the rest. Every package is `@wwchen/stack-<name>`, shares one version, and exposes an interface with providers behind it.

## Packages

| Package | Required | Holds | Depends on |
|---|---|---|---|
| `@wwchen/stack` (core) | yes | env, shared configs, Next helpers (API handler, config, base health check), request guards, cron, the CLI host, `sync-blocks` | — |
| `stack-infra` | yes, Vercel only | the build step, `doctor`, GitHub workflows (CI, weekly upgrade, Renovate), `vercel.json`, pushing settings to Vercel | core |
| `stack-db` | no | pool, SSL, production-database guard, migration status, PGlite harness, Neon commands, migrate before build, database health check | core, infra |
| `stack-auth` | no | see the auth and notify design; plus `user:create` and `user:role` | core, notify, db |
| `stack-notify` | no | email: Resend, the dev sink | core |
| `stack-fe` | no | LDS wiring, theme, icons, CSS, Storybook helpers and config, the Storybook CI job and preview deploy | core |
| `stack-connections` | no | linked third-party accounts, token encryption | core, auth, db |

The rule: a package depends on the core and on other packages' interfaces, never the reverse. The core knows no optional package.

## Extension points

The core and infra offer these; optional packages plug in. Each is built when the first package needs it.

- CLI commands: the CLI host runs commands from any installed `@wwchen/stack-*` package.
- Build steps: infra's build runs steps packages add (db: migrate first).
- Health checks: the core's health route runs checks packages add (db: the database).
- `doctor`: checks packages add (db: its Vercel variables).
- Env: each package exports its settings and production-required names.
- Template: a Copier question per optional package, its files, and its `CLAUDE.md` block.

## Order

1. Auth and notify (`2026-12-03-auth-notify-packages-design.md`).
2. Infra, and the CLI host and build-step extension points it needs.
3. Db, with the anonymous static site: a project with only core and infra.
4. Fe.
5. Connections.

Assume-roles for lower environments can come any time after step 1.
