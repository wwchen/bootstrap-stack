# Three kinds of app: creating one and keeping it current

Date: 2026-12-21 · Status: proposed

The stack is measured by how little it takes to create an app of each kind below and to keep it current. The target for each: created from the template with answers alone, live in one sitting, and every release taken as a pull request that needs no edit by hand.

## The kinds

| Kind | Answers | Packages beyond core, infra and fe |
|---|---|---|
| A site: pages anyone reads | `database: false` | none |
| A members' site: anyone signs up, signs in and sees their own content | `database`, `sign_in`, `mail` | db, auth, notify |
| A scheduled app: it calls other services' APIs, some of them on a schedule | `database`, `cron_route`; `sign_in` and `connections` where a person connects their own account | db; auth, notify and connections with those answers |

## Where 0.15.0 stands

Each kind, created from the template at v0.15.0 with `copier copy --defaults` and its answers.

| | Site | Members' site | Scheduled app |
|---|---|---|---|
| Typecheck, lint, tests, `stack check` and build pass as created | yes | yes | yes |
| Runs on a laptop with no account anywhere | yes | yes, on PGlite with a seeded admin and member | yes, on PGlite |
| What stops it | A page that loads anything from another origin: the Content-Security-Policy is fixed, and no setting reaches it | Sign-up: sign-in never creates a user | A schedule more often than daily: it needs a monitor outside the stack, set up by hand |

Two costs fall on every kind. Going live with a database is about fifteen steps by hand across Vercel, Neon, the mail provider and GitHub (runbook §1 to §6). Taking a release needs `STACK_BOT_TOKEN`, a token the app's owner creates and stores in each app; without it the upgrade is the same steps by hand.

## Projects, in order

Each project gets its own design, written when its turn comes.

1. **Sign-up, as a setting.** An app says in `stack.config.ts` whether anyone may create an account. The default is invite-only, as it is for every app today. Design: `2026-12-21-sign-up-design.md`.
2. **Settings that reach the running app.** The origins the Content-Security-Policy allows, the sign-in page's path and the pages anyone may see are settings in `stack.config.ts`, and one mechanism carries a setting to the code that serves requests.
3. **Going live in one sitting.** The `stack` command walks through the Vercel project, the database, the mail domain, the secrets and the first admin, does each step it can, and names each one it cannot.
4. **Upgrades with no hand work.** The files a release changes hold none of the app's own code: a page the stack owns has named places the app fills from its own files, the app's routes join the stack's request handling without editing it, and the upgrade pull request opens without a token the owner creates.
5. **Schedules more often than daily.** A job's schedule is a setting, whatever its interval, with nothing to set up outside the app.

The order puts what stops a kind outright first (1, 2), then what every new app pays once (3), then what every app pays each release (4). Project 5 is last because a daily schedule already works.

## Measuring

After each project the three apps are created again from the template and the table above is filled in again, with two counts beside it: the steps by hand from `copier copy` to a live URL, and from a release to a merged upgrade.
