# @wwchen/stack-infra

Hosting on Vercel for an app on [`@wwchen/stack`](../stack): Vercel's build command, a read-only audit of the linked Vercel project, and the command that takes the app live. Each runs what the app's composed packages contribute, so infra itself knows no database, sign-in or mail.

Peer: [`@wwchen/stack`](../stack), at this package's version.

Listing `@wwchen/stack-infra` in the app's `package.json` composes it: `@wwchen/stack-infra/stack`'s default export is its factory, and it takes no settings. It adds the three commands below and blocks in `AGENTS.md` and `CLAUDE.md`, written by `stack sync`; it owns no files and has no build step of its own.

## Commands

| Command | Does |
|---|---|
| `stack vercel-build` | Vercel's build command (`vercel.json`'s `"buildCommand": "pnpm exec stack vercel-build"`): runs every composed package's build steps in the order the `stack` CLI composes them, the stack's own first, then `next build`. A step that throws fails the build with `[build] <step>: <reason>`, and `next build` never runs |
| `stack launch` | takes the app to a live, checked address from the owner's terminal (below) |
| `stack doctor` | a read-only audit of the linked Vercel project (`vercel link`): infra checks the framework preset, then every composed package checks its own variables. Prints the findings, errors first, and exits 1 on an error; a check that throws is named with its package (`[doctor] <package>: <check>: <message>`), counted failed, and the other checks still run |

The doctor reads each variable's metadata through `vercel api` (name, type, environments, git branch, the integration's `configurationId` and comment), never a value, and hands only that to the packages' checks.

## `stack launch`

`pnpm exec stack launch` takes an app from the files `copier copy` leaves to a live address, and is safe to run again at any point. `docs/runbook.md`, §1, has the tools to install and what the owner is asked.

It checks that each tool the app needs is installed, recent enough and signed in (`gh` 2.6.0, `vercel` 69.10.0, and the packages' own), looks at what the services hold, asks what it needs, lists what it will do, and after one yes does it in this order, looking again before and after each step: the first commit and the Vercel project; the packages' steps that come before the settings; the settings on Vercel; production's first deploy, from a clean copy of the commit; the packages' steps that come after it; the private repository, pushed and connected. Then it asks the site's `/api/health` and runs `stack doctor`'s checks, and says `Live:` only when the site answers and no check fails.

Once Production has a deployment that is ready, the app is live: `launch` changes none of its settings, database or keys, deploys nothing itself, and lists what is missing. It may still link the folder, create or fill an empty repository and connect it (a push to an empty one that Vercel is already connected to starts a production build), make a first admin while there is none, and ask Resend to check a domain.

### Options

`stack launch [--yes]` and options that answer its questions: `--repo <name>`, `--team <team>`, `--project <name>`, `--neon-org <organization>`, `--neon-project <project>`, `--region <region>`, `--mail-from <address>`, `--admin <email>`. `--yes` is the yes to the list. A secret has no option, because other programs can see arguments: `launch` reads Google's keys and the app's own variables from the variables of the same names in its environment, and names each one it took in the list. With no terminal it asks nothing and opens no browser: while an answer or `--yes` is missing it says what it needs and exits 1, and with all of them it goes ahead and ends as "Exit code" says, which can still be 1. Three things have no option and need a terminal: choosing "None of these" where a question offers it, another name for the Neon project when the app's is taken, and pressing Enter after something only its owner can do.

### Exit code

0 when no step is left and the check passed; 1 when a step is left, the check failed or the run stopped; 2 for an option it does not have. Google's keys, once skipped, and the app's own variables are notes, not steps left. When anything it printed names `docs/runbook.md`, which is in this repository and not in the app's, its last line gives the address.

### What it reads and what it runs without

It reads three values back from Vercel and no others: `EMAIL_FROM`, `PRODUCTION_DATABASE_HOST` and `HEALTH_TOKEN`, which it sends to the production address alone. It never overwrites or deletes anything at a service (but for a half-built `seed-next` branch, which `stack neon seed` removes before it builds `seed`), and no secret is in an argument, a message or a file: each goes to Vercel's tool on stdin, and what a child process needs is in its environment.

The tools and child processes run without what another app may have left in the shell (`VERCEL_ORG_ID`, `VERCEL_PROJECT_ID`, `VERCEL_TEAM_ID`, `NEON_PROJECT_ID`, `RESEND_API_KEY`) and without any variable a package sets on Vercel. `gh` is kept on github.com.

### Limits

- It knows GitHub alone: an `origin` elsewhere is left for its owner to push to and connect.
- Variables that a Vercel team shares between projects are not read, so one of those is reported as missing, and a first launch gives the project its own.
- An app in a subfolder of its repository is not taken live by it (`docs/runbook.md`, §3).

## How a package joins

A package gives `launch` on its `StackPackage`: `(run: LaunchRun) => Promise<LaunchPart>`, loaded only when `launch` runs. A `LaunchPart` holds, each optional, `tools` (`LaunchTool`: how to install it, its lowest version, how to tell it is signed in and how to sign in), `variables` (`LaunchVariable`: a name, its environments, whether it can be read, and `"made"` or a function for the value) and `steps` (`LaunchStep`: `look`, which answers a `LaunchState`, and `do`, before the settings or after the deploy). A `LaunchQuestion` is what `run.answer` asks. The types are [`@wwchen/stack`](../stack)'s.

