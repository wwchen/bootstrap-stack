# Going live in one sitting: `stack launch`

Date: 2026-12-26 · Status: proposed

Project 3 of `2026-12-21-three-kinds-of-app-roadmap.md`: one command that takes an app from the template to a live URL, does each step it can, and names each one only its owner can do. It lives in `@wwchen/stack-infra`, with a part in every package that has something to set up.

## Intent

The stack is measured by how little it takes to create an app of each kind. Creating one is a single `copier copy`; putting it on the internet is a runbook of about six steps for a site and about fifteen for an app with sign-in or a schedule, across four services. The owner wants to go from an idea to a link they can send someone without reading that runbook. They run the command in their own terminal.

| | At 0.17.1 |
|---|---|
| Creating the repository, the Vercel project and the Neon project | By hand, from the runbook |
| The database's `seed` and `preview` branches | `stack neon seed` and `stack neon reset-preview --set-vercel`, once a Neon project exists and `NEON_PROJECT_ID` is exported |
| Production's and Preview's variables | By hand, one at a time, except Preview's two database URLs |
| The first admin | `stack user:create` against a file holding production's URL, which the owner writes and deletes |
| Whether the setup is right | `stack doctor` says so afterwards, and changes nothing |

## Goals

- One command, `pnpm exec stack launch`, from the files `copier copy` leaves to a live URL. The steps left by hand are at most these, with the sign-ins once per machine and not per app:

| Kind | Steps by hand |
|---|---|
| A site | create it from the template, run `stack launch`, let Vercel see the new repository |
| A members' site or a scheduled app, on a mail domain already verified | the same three |
| … on a new mail domain | one more: add its DNS records |
| … with Google sign-in | one more: make the keys at Google |

- It lists everything it will do and creates nothing until the owner says yes.
- It is safe to run again, at any point and on any app: it does what is missing and nothing else.
- It says an app is live only after the site answers and `stack doctor` finds no error. On a new app it leaves the doctor with no warning either.
- The first pull request's preview builds and signs people in with no further setup.
- A package brings its own steps, so an app is asked only about what it has, and a new package joins without a change to infra.

## Non-goals

- Buying a domain, moving to a paid plan, or adding a custom domain to the Vercel project.
- The second Vercel project for Storybook previews, and `STACK_BOT_TOKEN` (project 4).
- Schedules more often than daily (project 5), and any monitor outside the stack.
- Preparing a laptop for development. `stack dev-setup` does that, and `launch` ends by naming it.
- Undoing a launch. It names what it made, and the owner deletes it at each service.
- Signing in without a person. An app's owner signs in to each tool once, in a browser or with a key of the tool's own.

## Anti-goals

- **A second run that changes something.** Nothing that exists is overwritten, replaced or deleted, whoever made it.
- **Production's data or secrets in a preview.**
- A secret printed, written to a file, or put in a program's arguments, where `ps` shows it.
- "Live" said of a site nobody has checked.
- Taking over something because its name matches: an existing repository, project or database is used only when the app is already linked to it or the owner says so.
- A record of its own that can disagree with the services.

## Approaches

### Reaching the services

1. **Each service's own command-line tool** (the owner's choice). `gh`, `vercel`, `neon` and `resend` each do their part and hold their own sign-in. The stack already runs `vercel` and `neon` this way, so its commands become steps of this one, and it works with the accounts and the mail domain the owner has. The cost is four tools to install once, and output that can change between versions.
2. **Vercel's Marketplace creates the database and the mail account** (dropped). The fewest sign-ins and the least code. But the database lives in a Neon organization Vercel manages, which it cannot be moved out of and which uninstalling the integration deletes; its preview databases are copies of production, which the stack refuses; and mail gets a new Resend account.
3. **Each service's API, with keys the owner makes** (dropped). Nothing to install, but the owner makes and keeps a powerful key for each service, and the stack has the most code to maintain.

### Knowing what is done

1. **Look at the services every time** (chosen). Each step asks the service whether its result exists. Nothing to keep in step, it works on an app that went live by hand, and a half-finished run picks up where it stopped.
2. **A file recording finished steps** (dropped). Faster, but wrong as soon as someone changes a service by hand.

### Where the steps live

1. **In each package** (chosen), as the doctor's checks and the build's steps do.
2. **All in infra** (dropped). One file to read, but infra would name the database, mail and sign-in, and a new package could not join without it.

## What the owner sees

A members' site, on a machine that is signed in to all four tools and a mail domain that is already verified:

```
$ pnpm exec stack launch
my-app: hosting, database, sign-in, mail

  Send mail from? [My App <login@mail.example.com>]
  First admin's email? [you@example.com]

I will
  1. commit these files, create the private repository you/my-app and push
  2. create the Vercel project my-app and connect the repository
  3. create the Neon project my-app (aws-us-east-1)
  4. build its seed and preview databases
  5. make two Resend keys that can only send, from mail.example.com
  6. set Production's and Preview's settings on Vercel, with different secrets
  7. deploy to production
  8. make you@example.com the first admin

Go ahead? [y/N] y

  ✓ 1  github.com/you/my-app
  ! 2  Only you can: let Vercel see the repository.
       https://github.com/apps/vercel/installations/select_target
       Press Enter when it's done, or s to skip.
  ✓ 2  connected
  ✓ 3  my-app
  ✓ 4  seed, preview
  ✓ 5  2 keys
  ✓ 6  13 settings
  ✓ 7  deployed
  ✓ 8  you@example.com

Checked: the site answers; setup check: no errors, no warnings
Live: https://my-app.vercel.app

To work on it here: pnpm exec stack dev-setup, then pnpm dev
```

A site has steps 1, 2 and 7, step 6 when it has a scheduled job, and no questions. A new mail domain adds this to the end, and exits 1 because something is left:

```
Live: https://my-app.vercel.app, but it cannot send mail yet, so nobody can sign in there.

Only you can: add these records where mail.example.com's DNS is managed.
  TXT  resend._domainkey.mail   p=MIGfMA0…
  MX   send.mail                feedback-smtp.us-east-1.amazonses.com  (priority 10)
  TXT  send.mail                v=spf1 include:amazonses.com ~all
Mail starts by itself once Resend has checked them. Run this again to see.
```

Run again on an app with nothing missing:

```
my-app: hosting, database, sign-in, mail
Everything is in place.
Checked: the site answers; setup check: no errors, no warnings
Live: https://my-app.vercel.app
```

The wording is a starting point. The order, the numbering, the single yes and what each ending says are decided.

## How a run goes

1. **Tools.** The tools the app's packages need, each installed and at least the lowest version the stack knows. One missing or too old stops the run with the line that installs it. One not signed in: `launch` offers to run that tool's own sign-in, and the tool opens the browser.
2. **Look.** Every step looks at what exists and answers *done*, *to do* (a line for the list) or *only you* (what, where and why). A step whose answer depends on something not made yet says *to do*.
3. **Ask.** Everything it needs to know, before anything is made, so the owner can say yes and walk away until an *only you* step stops it. A question with one possible answer is not asked.
4. **List, then one yes.** Anything but yes ends the run with nothing made.
5. **Do.** In order. A step that fails stops the run: it names the step, the tool's own message stays on the screen, and it says that running again carries on from there. An *only you* step waits for Enter, looks again, and can be skipped when the rest does not need it.
6. **Check.** The production address answers `/api/health` with 200, and `stack doctor` has no error. Then "Live", or what is wrong.

It exits 0 when nothing is left, else 1.

## The steps

| Order | Step | Package | Done when |
|---|---|---|---|
| 1 | Commit and push | infra | `origin` exists, and has this commit or production has run |
| 2 | Vercel project, connected to the repository | infra | the folder is linked, and the project has the repository |
| 3 | Neon project | db | the folder is linked (`.neon`) or `NEON_PROJECT_ID` names one |
| 4 | `seed` and `preview` branches | db | both exist |
| 5 | Mail domain and keys | notify | the sender's domain is in Resend, and Production and Preview each have a key |
| 6 | Settings | infra, from every package's list | every name on the list is set for its environments |
| 7 | Deploy | infra | production is running and no setting was added in this run |
| 8 | First admin | auth | production has an admin |

**Commit and push.** A folder with no commit yet gets one, of everything Git does not ignore; its message is the builder's. A folder with commits and uncommitted changes stops the run: the owner commits first. So does a folder on a branch other than the repository's main one. An app that has an `origin` keeps it, and once production has run this step does nothing, because on a live app a push is a deploy.

**Vercel project.** The list names the team when the owner has more than one. When Vercel cannot see the repository, that is an *only you* step that can be skipped: the deploy goes from the machine, and pushes start deploying once Vercel is let in.

**Neon project.** In `aws-us-east-1`, beside the region Vercel runs functions in by default, unless the owner says otherwise. The step writes the project's and the organization's ids to `.neon`, the file Neon's own tool keeps them in, which every app with the database already ignores; it pins no branch.

**`seed` and `preview`.** `stack neon seed` when there is no `seed`, then a `preview` cut from it when there is none. A `preview` that exists is used as it is: `launch` points Preview at it and never cuts it again, which would drop its data.

**Mail domain.** The question offers an address on a domain already verified in Resend, when there is one. An address on a domain Resend does not know adds the domain, asks Resend to check it, and shows the records it wants. `EMAIL_FROM` is the final address from the start, so nothing has to change when the domain is verified, and the rest of the run does not wait for it. Until then the owner can sign in on a preview, which needs no mail.

**Deploy.** From this folder, at the pushed commit, when production has never run. An app that is already live is never given new code by this command: when settings were added, the deployment that is serving is redeployed so that they take effect, and the list says so.

**First admin.** After the deploy, whose build creates the tables. It asks production's database whether anyone is an admin and stops there if so. Otherwise it makes the address an admin, adding the user when there is none. Production's URL comes from Neon and reaches that one child process in its environment, with the opt-in the build's migration uses; no file is written.

## The settings on Vercel

Each package lists its variables; infra sets them all, each value on the tool's stdin.

| Variable | Package | Production | Preview | Value |
|---|---|---|---|---|
| `CRON_SECRET` | core, when `vercel.json` has a cron | its own | its own | made, can be read |
| `HEALTH_TOKEN` | core, when a package has a health check | its own | its own | made, can be read |
| `DATABASE_URL`, `DATABASE_URL_UNPOOLED` | db | production's | `preview`'s | from Neon |
| `PRODUCTION_DATABASE_HOST` | db | the same in both, and in Development | | from Neon, can be read |
| `BETTER_AUTH_SECRET` | auth | its own | its own | made |
| `PREVIEW_SIGN_IN_SECRET` | auth, when `assume.signInWithoutMail.preview` is `"secret"` | never | its own | made, can be read |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | auth, when the app offers Google | asked | never | the owner's |
| `RESEND_API_KEY` | notify | its own | its own | a sending-only key, limited to the domain |
| `EMAIL_FROM` | notify | the same in both | | asked, can be read |
| `TOKEN_ENCRYPTION_KEY` | connections | its own | its own | made |
| The app's own | the app | asked | never | the owner's |

- "Can be read" is a Vercel setting whose value the project's members can look up in the dashboard. A person has to type `PREVIEW_SIGN_IN_SECRET` into a form, and give `CRON_SECRET` or `HEALTH_TOKEN` to a monitor. Every other value is stored as a secret Vercel never shows again.
- "Made" is 32 random bytes, base64.
- The app's own are the names in `.env.example` outside the stack's blocks. `launch` asks for each that Production lacks, without showing what is typed; Enter skips it, and the ending names each one skipped. The app offers Google when `src/lib/auth.ts` names `GOOGLE_CLIENT_ID`; the question shows the redirect address Google needs.
- A variable that exists for an environment is left alone, whatever it holds, and `stack doctor` reports what is wrong with it. `launch` never reads a value back from Vercel.

## Rules every step keeps

- **What the app is linked to is the only claim.** Git's `origin`, `.vercel/project.json`, and `.neon` or `NEON_PROJECT_ID`. When the app is not linked and the service already has something by the name `launch` would use, it asks: use that one, or choose another name.
- **A live app without a link is never given a second database.** When Production already has a `DATABASE_URL` and the folder names no Neon project, `launch` asks which project it is and creates none.
- **`NEON_PROJECT_ID` left over from another app.** Every `stack` command reads the project from `.neon` when the variable is not set, and refuses when the two name different projects, saying both. In an app with no `.neon`, `launch` shows the name of the project the variable points at and asks whether it is this app's.
- **Previews never touch production.** The checks `stack neon seed` and `reset-preview` make today hold on this path too: no Preview value is written that resolves to production's endpoint.
- **A step's environment stays its own.** The database commands set `DATABASE_URL` in the process they run in; a step that does so runs in a child process.
- **What a failed run leaves behind is named.** A Resend key whose value never reached Vercel cannot be used or read again; the next run makes another and says which one to delete.

## What a package brings

`StackPackage` gains one optional entry for `launch`, loaded only when it runs. It holds three things, each optional:

- **tools:** the program, how to install it, its lowest version, how to tell that it is signed in, and the arguments that sign in;
- **variables:** the name, the environments, whether it can be read, and where the value comes from: made, asked, or a step's result;
- **steps:** a name, whether it goes before the settings or after the deploy, *look* and *do*.

Infra runs the packages in the order the `stack` command already composes them. A step's result reaches the variables that name it, and nothing else. `@wwchen/stack-notify` imports no stack package, so its part is plain data and functions with the shape written out, as its doctor's check is.

The command's context gains a way to ask a question, with an answer that can be hidden, and tests replace it as they replace `exec`.

## Answering up front

Every question has an option: `--repo`, `--team`, `--neon-org`, `--neon-project`, `--region`, `--mail-from`, `--admin` and `--yes`. A secret has none, because arguments are visible to other programs: it is read from the variable of the same name in `launch`'s own environment. With no terminal, `launch` asks nothing and opens no browser: it lists what it still needs, or what only the owner can do, and exits 1.

## Constraints

- Lowest versions, those this design was checked against: `vercel` 69.10.0, `neonctl` 9.23.0, `resend-cli` 2.36.0. `gh` at any 2.x.
- The tools run through the context's `exec`, with an argument array and never a shell.
- Neon's free plan and Resend's have limits on projects, domains and mail. A refusal is the tool's own message; `launch` does not count for them.
- `stack launch` changes nothing about an app that never runs it, so an upgrade needs no codemod.

## Testing

- Every step against fakes of the four tools that keep state, so "run it again" is a test of each step: a second run makes nothing.
- Each run cut short after each step, then run again to the end: one repository, one Vercel project, one Neon project, one value of each variable.
- An app that is already live: linked and complete; linked with settings missing; live with no `.neon`; and with `NEON_PROJECT_ID` pointing at another app.
- No secret in any argument list, in anything printed, or in any file, across a whole run.
- The three kinds from the template: each is asked only about its own packages.

**On real accounts.** The tools were read, not run: this design rests on their help and documentation. After the release that carries `launch`, its owner creates the three apps from the template and launches each from their own terminal, which gives the roadmap's counts. What to watch for: whether Resend makes a domain-limited key for a domain that is not verified yet (if not, the key is sending-only without the limit), what `vercel git connect` says when it cannot see the repository, and the shape of each tool's JSON. Until that run the runbook keeps the steps by hand as they are, below `launch`.

## Documentation

- The runbook's §1 to §3 and §5 open with `stack launch`, and keep each step by hand as the way to do one thing alone.
- Copier's message after a copy names the command.
- Each package's README lists what it brings to `launch`; infra's describes the command.
- The roadmap: project 3's line, and the table and counts once the three apps have been launched.

## Left to the builder

The exact types and file layout; the wording of questions and messages; the JSON each tool returns; how long to wait for the site to answer; how a skipped step shows in the list; and whether `seed` and `preview` are one step or two.
