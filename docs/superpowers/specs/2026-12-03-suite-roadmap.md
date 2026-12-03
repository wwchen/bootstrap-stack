# The stack as a suite of packages

Date: 2026-12-03 · Status: proposed

A new app takes the required packages and picks the rest. Every package is `@wwchen/stack-<name>` and shares one version. An optional package defines an interface with providers behind it where a second provider is plausible (auth, email); the core and infra are Vercel and Next.js only and do not pretend otherwise.

## Packages

| Package | Required | Holds | Depends on |
|---|---|---|---|
| `@wwchen/stack` (core) | yes | env, shared configs, Next helpers (API handler, config, base health check), request guards, cron, the CLI host, `sync-blocks` | — |
| `stack-infra` | yes, Vercel only | the build step, `doctor`, GitHub workflows (CI, weekly upgrade, Renovate), `vercel.json`, pushing settings to Vercel | core |
| `stack-db` | no | pool, SSL, production-database guard, migration status, PGlite harness, Neon commands, migrate before build, database health check | core, infra |
| `stack-auth` | no | see the auth and notify design; plus `user:create`, `user:role` and its agent rules ("sign-in never creates a user", today in the core's block) | core, notify; `drizzle-orm` as a peer. Its CLI commands find the database through `stack-db` when installed |
| `stack-notify` | no | email: Resend, the dev sink | none (`zod` only) |
| `stack-fe` | no | LDS wiring, theme, icons, CSS, Storybook helpers and config, the Storybook CI job and preview deploy | core |
| `stack-connections` | no | linked third-party accounts, token encryption | core, auth, db |

Schema: one migration history per app, owned by the app. A package with tables ships definitions, never runs migrations, changes them only additively, and drops something only through a release that names a required prior release. The full process is in the auth and notify design (Schema changes); every package with tables follows it.

The rule: a package may depend on the core and on other packages' interfaces, never the reverse. The core knows no optional package. One version for all means a change to any package releases all of them; the changelog says which changed.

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
