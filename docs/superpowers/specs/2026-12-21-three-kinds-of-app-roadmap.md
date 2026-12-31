# Three kinds of app: creating one and keeping it current

Date: 2026-12-21 · Status: proposed

The stack is measured by how little it takes to create an app of each kind below and to keep it current. The target for each: created from the template with answers alone, live in one sitting, and every release taken as a pull request that needs no edit by hand.

## The kinds

| Kind | Answers | Packages beyond core, infra and fe |
|---|---|---|
| A site: pages anyone reads | `database: false` | none |
| A members' site: anyone signs up, signs in and sees their own content | `database`, `sign_in`, `mail` | db, auth, notify |
| A scheduled app: it calls other services' APIs, some of them on a schedule | `database`, `cron_route`; `sign_in` and `connections` where a person connects their own account | db; auth, notify and connections with those answers |

## Where the stack stands with settings that reach the running app

Each kind, created with `copier copy --defaults` and its answers, then run locally. The template and the packages are 0.17.0's.

| | Site | Members' site | Scheduled app |
|---|---|---|---|
| Typecheck, lint, tests, `stack check` and build pass as created | yes | yes | yes |
| Runs on a laptop with no account anywhere | yes | yes, on PGlite; a new person signs up through the local mail file | yes, on PGlite; its job route answers with the secret |
| What stops it | Nothing outright: a page loads from the origins `stack.config.ts` lists. A wildcard host or a whole scheme (`https:`, `blob:`) has no setting | Nothing outright | A schedule more often than daily: it needs a monitor outside the stack, set up by hand |
| Steps by hand to a live URL | about six | about fifteen | about fifteen |
| Steps by hand to take a release without `STACK_BOT_TOKEN` | about six | about six | about six |

The two counts fall on every kind, and are read from the runbook (§1 to §6), not performed. A site needs GitHub and Vercel; a database adds Neon, and mail its provider. Taking a release by itself needs `STACK_BOT_TOKEN`, a token the app's owner creates and stores in each app.

## Projects, in order

Each project gets its own design, written when its turn comes.

1. **Sign-up, as an option.** An app says where it configures sign-in, `src/lib/auth.ts`, whether anyone may create an account. The default is invite-only, as it is for every app today. Design: `2026-12-21-sign-up-design.md`. Released in 0.16.0.
2. **Settings that reach the running app.** The origins the Content-Security-Policy allows, the sign-in page's path and the pages anyone may see are settings in `stack.config.ts`, and one mechanism carries a setting to the code that serves requests. Design: `2026-12-23-running-app-settings-design.md`. Released in 0.17.0.
3. **Going live in one sitting.** The `stack` command walks through the Vercel project, the database, the mail domain, the secrets and the first admin, does each step it can, and names each one it cannot. Design: `2026-12-26-launch-design.md`. Built; its counts wait for the three real launches.
4. **Upgrades with no hand work.** The files a release changes hold none of the app's own code: a page the stack owns has named places the app fills from its own files, the app's routes join the stack's request handling without editing it, and the upgrade pull request opens without a token the owner creates.
5. **Schedules more often than daily.** A job's schedule is a setting, whatever its interval, with nothing to set up outside the app.
6. **A second sign-in provider: an identity-aware proxy.** Cloudflare Access signs people in before a request reaches the app; the app verifies the signed header Access adds and finds the person's role in its own user table. It suits a private app with a few people: no sign-in mail, no sessions to keep, and who may come in is a policy at Cloudflare. It asks the most of `createAuth`'s provider interface, which is shaped by the one provider there is.

The order puts what stops a kind outright first (1, 2), then what every new app pays once (3), then what every app pays each release (4). Project 5 is after them because a daily schedule already works, and project 6 is last because no kind waits on it.

## Measuring

After each project the three apps are created again from the template and the table above is filled in again, with two counts beside it: the steps by hand from `copier copy` to a live URL, and from a release to a merged upgrade.
