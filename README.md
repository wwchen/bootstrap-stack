# bootstrap-stack

A shared stack for small apps: Next.js 16, Neon Postgres, Better Auth (magic links), Resend, and lew-ds, shipped as things that move together under one version:

- **The npm packages** (`packages/`), published together:

  | Package | For |
  |---|---|
  | `@wwchen/stack` | env validation, the Next.js integration, shared tool configs, and the `stack` CLI |
  | `@wwchen/stack-db` | the database, optional: its client and variables, the migrations check, test databases (PGlite, or Postgres through `TEST_DATABASE_URL`), and the Neon branch and migration commands (`stack with-neon`, `stack dev`, `stack neon`, `stack db:check`, …) |
  | `@wwchen/stack-auth` | sessions and sign-in, invite-only unless the app opens sign-up: `createAuth`, the Better Auth provider and its tables, the `proxy.ts` helpers |
  | `@wwchen/stack-connections` | connected accounts, optional: a signed-in person connects an account at another service and the app stores its token encrypted (`connectionTable`, `createConnections`, `TOKEN_ENCRYPTION_KEY`), with its agent rules and two `stack doctor` warnings |
  | `@wwchen/stack-notify` | sending mail: Resend in production, a sink file everywhere else |
  | `@wwchen/stack-fe` | the front end: the lew-ds wiring, theme cookie, icon sprite and its usage check, the Tailwind and LDS stylesheets, and the Storybook preview |
  | `@wwchen/stack-infra` | hosting on Vercel: `stack vercel-build` (each composed package's build steps, then `next build`), `stack doctor` (a read-only audit of the Vercel project, with each composed package's checks) and `stack launch` (takes a new app live from the owner's terminal) |
  | `@wwchen/stack-upgrade` | moves an app onto a release: run with `pnpm dlx` by Copier's task on `copier update`, never installed in the app |

- **A Copier template** (`template/`, with `copier.yml` at the repository root): a new app, ready to deploy, with a Storybook (built in CI, and deployable as a second Vercel project), plus the CI, Renovate and `copier update` workflows that keep it current.

`examples/basic` (every package) and `examples/minimal` (the core, `@wwchen/stack-infra` and `@wwchen/stack-fe` alone, with no database, sign-in or mail) are the template rendered: never committed, rendered fresh by this repository's CI and by `pnpm example`, then built and tested, so the template cannot drift from a working app.

## Principles

1. **One way to do each thing.** The stack picks GitHub, Vercel, Next.js, Neon, Better Auth, Resend and LDS, and gives each concern one answer. Options are added only where an app genuinely differs (Google sign-in, a cron route).
2. **The template is the reference app.** CI renders it into `examples/basic` and `examples/minimal`, builds them and runs their tests; there is no second copy to drift.
3. **Apps stay current by default.** One version covers the packages, template and shared CI. Each app gets one upgrade PR a week, and a release that changes the shape of the app's own code ships a codemod (`@wwchen/stack-upgrade`) that runs in that PR; an app that falls behind still upgrades in one step.
4. **A small core; the rest composed.** `@wwchen/stack`, `@wwchen/stack-infra` and `@wwchen/stack-fe` are the required packages. An app's `package.json` is the only list of the stack packages it uses: the core finds each dependency that exports `./stack`, and each brings its own commands, build steps, `stack doctor` checks, environment variables, agent rules and files, which `stack sync` writes; the core imports none of them and holds no database code. `stack.config.ts`, which every app has, holds only settings: the core's, such as the other origins the app's pages load from, and those of the packages that take any. `stack sync` writes what the running app needs of them into `src/stack/settings.ts`.
5. **Safe by default, not by discipline.** Local tooling and preview builds refuse the production database; dev and preview data come from a fake `seed` branch; sign-in creates a user only where the app opens sign-up, and only for an address its holder proved; authorization is checked on every request.
6. **Agents are first-class contributors.** The rules an agent needs live in the repository, in `CLAUDE.md` and `AGENTS.md` blocks the stack's packages own and `stack sync` keeps current. Agents open pull requests and get them green; the owner merges.
7. **Reproducible.** Node, pnpm and every dependency the stack names are pinned exactly.
8. **Opinions are written down where they can be checked.** Where a rule can be enforced by a tool, it is; the table below says which rules are only conventions.

Where it is going: a suite of `@wwchen/stack-*` packages, with a required core, Vercel infra and front end, and optional packages for the database, auth, email and connected accounts (`docs/superpowers/specs/2026-12-03-suite-roadmap.md`). It is eight: the stack, the front end, the database, auth, connected accounts, notify, infra and the upgrade.

## Design choices

| Concern | Choice | Why |
|---|---|---|
| Hosting | Vercel only; migrations run in the build (`stack vercel-build`), never on boot | The old deployment serves while the new one builds, so every migration is expand-then-contract |
| Framework | Next.js App Router; server components by default; `src/proxy.ts` for the request hook | Less client code; the proxy only looks for a session cookie, every page and route checks the session itself |
| Database | Optional. Neon Postgres, a branch per developer cut from `seed`; Drizzle; PGlite in tests; one migration history per app, in which the stack's tables are definitions the app generates | Real Postgres everywhere without real people's data outside production; every statement that runs against an app's database is in that app's repository |
| Auth | Better Auth in the app, invite-only unless the app opens sign-up, magic links by default, Google optional, passwords opt-in and never served over HTTP; database sessions | Removing a user signs them out at once; no sign-up surface unless the app opens one, and then the mail it sends strangers is counted and capped |
| Email | Resend over plain `fetch` in production; a file sink everywhere else | No SDK; tests and dev sign in with no mail account |
| Frontend | LDS through `@wwchen/stack-fe`; Tailwind for layout only; container queries; theme from a cookie | One design system, correct on the first render, no hand-rolled controls |
| Scheduled jobs | Vercel Cron behind `CRON_SECRET`; routes answer counts only | The secret can trigger jobs and nothing else |
| Secrets and config | Variables named in `.env.example`, values only in Vercel and local `.env`; no deployment domain or project id in the repo | A public repository leaks nothing |
| Upgrades | Copier for template files, npm for code, a codemod for the app's own code, one weekly PR; Renovate for everything else | One reviewable change per release |
| Releases | release-please from conventional commits; npm trusted publishing with provenance | No long-lived npm token |

## Code hygiene

| Rule | Enforced by | Here | In apps |
|---|---|---|---|
| Format: 2 spaces, 100 columns, double quotes, semicolons, trailing commas | Biome formatter (`configs/biome.json`) | yes | yes |
| Lint: Biome's recommended rules, warnings fail | `biome ci --error-on-warnings` | yes | yes |
| Types: `strict` TypeScript | `tsc --noEmit` | yes | yes |
| Gate: lint, typecheck, test pass before a task is done | CI (`ci-passed` is the one required check) | yes | yes |
| Prose is never hard-wrapped (comments, Markdown) | `scripts/check-wraps.mjs` in `pnpm lint` | yes | no, convention |
| Conventional-commit PR titles | `pr-title` workflow | yes | no |
| Dependencies pinned exactly; the template agrees with the package | `toolchain.test.ts`, `pnpm sync-pins` | yes | through the upgrade PR |
| Package code reads `process.env` only in `src/env/`; no `"use server"` module in the package | `toolchain.test.ts` | yes | not applicable |
| Agent rules blocks match the stack | `stack check` (runs `stack sync --check`) | — | yes |
| Every story builds | Storybook build in CI | — | yes |
| Relative imports carry `.ts`; `@/` only in `src/app`, `src/components`, `tests` | Convention (code that runs as plain Node fails at run time without it) | yes | yes |
| Route handlers validate input with zod first; another user's row answers 404 | Convention; `readJson` and `apiHandler` make it the easy path | — | yes |
| Components stay under 300 lines; `"use client"` only on leaves | Convention | — | yes |
| Generated migrations are never edited by hand | Convention | — | yes |
| No secrets or `.env` committed | `.gitignore` only; no secret scanner | yes | yes |
| A new dependency needs a reason in its commit message | Convention | yes | yes |
| Comments state the rule or the reason, not the history | Convention | yes | yes |

## Start an app

```sh
uvx --from copier==9.19.1 copier copy --trust gh:wwchen/bootstrap-stack my-app
cd my-app
pnpm exec stack launch    # puts it on the internet
```

Copier asks for the app's name and the packages it starts with: `database`, `sign_in` (asked only with a database), `mail` (asked only without sign-in, which brings it), then `sign_up` (anyone may create an account), `google_sign_in` and `connections` (each only with sign-in) and `cron_route`. `database`, `sign_in` and `cron_route` default to yes; `mail`, `sign_up`, `google_sign_in` and `connections` to no. It then runs `git init` (on `main`, unless the folder is already in a repository), installs dependencies and runs `stack sync`, which writes the stack's blocks, files and generated modules (the template's tasks, which is why it needs `--trust`). The app's `package.json` lists the packages it has; adding or dropping one later is an edit there, followed by `stack sync`. Dropping one also means setting its answer to false in `.copier-answers.yml` (`database` for `@wwchen/stack-db`, `sign_in` for `@wwchen/stack-auth`, `mail` for `@wwchen/stack-notify`, `connections` for `@wwchen/stack-connections`), or the next `copier update` writes its scaffold-once files again; and when `@wwchen/stack-auth` goes, `authSettings` and its import go from `stack.config.ts`, because `stack` refuses settings for a package `package.json` does not list. `stack launch` creates the Vercel project, the database, the mail keys, the settings, the first deploy, the first admin and the repository, as far as the app's packages need them; `docs/runbook.md`, §1, has the tools it needs, and the rest of the runbook each step by hand.

## Keep an app current

A release publishes the packages, tags `vX.Y.Z`, and moves the template and the shared CI workflow to that tag. Each app's weekly `copier-update` workflow then opens one PR with the whole upgrade: the packages and their peers, the workflow ref, `copier update` (whose task runs the release's codemod, `@wwchen/stack-upgrade`) and `stack sync`. Renovate keeps the app's other dependencies. See `docs/upgrading.md`.

## Work on this repository

```sh
pnpm install
pnpm example   # renders the template into examples/basic and examples/minimal; needs Copier: `uv` or `copier` on PATH
pnpm lint && pnpm -r build && pnpm typecheck && pnpm test
```

Commits follow conventional-commit style: release-please reads them to choose the next version.

Prose is never hard-wrapped: each paragraph or list item in a comment or a Markdown file is one line. `pnpm lint` fails on a wrapped one, and `node scripts/check-wraps.mjs --fix` joins it.

To move a pinned version (a dependency or peer of a package: `next`, `react`, the lew-ds packages, `drizzle-orm`, …), edit it in the `packages/*/package.json` that names it (in each, when several do), then run `pnpm sync-pins`: it writes the version into the template, renders the examples again and updates the lockfile. The toolchain test fails while they disagree.

| Path | What it is |
|---|---|
| `packages/stack`, `packages/fe`, `packages/db`, `packages/auth`, `packages/connections`, `packages/notify`, `packages/infra`, `packages/upgrade` | `@wwchen/stack`, `@wwchen/stack-fe`, `@wwchen/stack-db`, `@wwchen/stack-auth`, `@wwchen/stack-connections`, `@wwchen/stack-notify`, `@wwchen/stack-infra`, `@wwchen/stack-upgrade`, each built with `tsc` |
| `template/`, `copier.yml` | the Copier template |
| `examples/basic`, `examples/minimal` | the template rendered by `pnpm example`, with every package and with the core, infra and fe alone (git-ignored) |
| `.github/workflows/app-ci.yml` | the CI apps call (`ci-passed` is the one required check) |
| `docs/` | `runbook.md` (setting up and running an app) and `upgrading.md` |

## Release

One version covers the packages, template and workflow. Merge the release-please PR on `main`: it tags `vX.Y.Z` and the release workflow publishes notify, the stack, fe, db, auth, connections, infra and the upgrade to npm, in that order (each after what it depends on), with provenance. A package's first publish is a step by hand; see the runbook.
