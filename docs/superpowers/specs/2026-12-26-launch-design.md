# Going live in one sitting: `stack launch`

Date: 2026-12-26 · Status: approved 2026-12-28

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
- It is safe to run again, at any point and on any app. Until production has run it does what is missing; once production has run it changes nothing the app runs on, and names what is missing.
- It says an app is live only after the site answers and `stack doctor` finds no error. On a new app it leaves the doctor with no warning either.
- The first pull request's preview builds and signs people in with no further setup, unless the app requires a variable of its own, which `launch` names.
- A package brings its own steps, so an app is asked only about what it has, and a new package joins without a change to infra.

## Non-goals

- Buying a domain, moving to a paid plan, or adding a custom domain to the Vercel project.
- The second Vercel project for Storybook previews, and `STACK_BOT_TOKEN` (project 4).
- Schedules more often than daily (project 5), and any monitor outside the stack.
- Changing an app that is already live: adding a database or mail to it, or repairing its settings. `launch` names what it lacks, and the runbook has the steps.
- An app in a subfolder of a repository. `launch` says so and stops, and the runbook has the steps.
- Preparing a laptop for development. `stack dev-setup` does that, and `launch` ends by naming it.
- Undoing a launch. It names what it made, and the owner deletes it at each service.
- Signing in without a person. An app's owner signs in to each tool once, in a browser or with a key of the tool's own.

## Anti-goals

- **A second run that changes something.** Nothing that exists is overwritten, replaced or deleted, whoever made it.
- **A live app given another database, other secrets or new code.**
- **Production's data or secrets in a preview.**
- A file Git ignores, uploaded to Vercel.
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
Signed in: GitHub you, Vercel acme, Neon Mine

  Send mail from? [My App <login@mail.example.com>]
  First admin's email? [you@example.com]

I will
  1. commit these files and create the Vercel project my-app
  2. create the Neon project my-app (aws-us-east-1)
  3. build its seed and preview databases
  4. make two Resend keys that can only send, from mail.example.com
  5. set Production's and Preview's settings on Vercel, with different secrets
  6. deploy to production
  7. make you@example.com the first admin
  8. create the private repository you/my-app, push, and connect it to Vercel

Go ahead? [y/N] y

  ✓ 1  my-app
  ✓ 2  my-app
  ✓ 3  seed, preview
  ✓ 4  2 keys
  ✓ 5  13 settings
  ✓ 6  https://my-app.vercel.app
  ✓ 7  you@example.com
  ! 8  Only you can: let Vercel see the repository.
       https://github.com/apps/vercel/installations/select_target
       Press Enter when it's done, or s to skip.
  ✓ 8  github.com/you/my-app: a push to main now deploys

Checked: the site answers; setup check: no errors, no warnings
Live: https://my-app.vercel.app

To work on it here: pnpm exec stack dev-setup, then pnpm dev
```

A site has steps 1, 6 and 8, step 5 when it has a scheduled job, and no questions. A new mail domain adds this to the end, and exits 1 because something is left:

```
Live: https://my-app.vercel.app, but not finished.

Still to do:
  add these records where mail.example.com's DNS is managed: it cannot send mail yet.
    TXT  resend._domainkey.mail  p=MIGfMA0…
    MX   send.mail               feedback-smtp.us-east-1.amazonses.com  (priority 10)
    TXT  send.mail               v=spf1 include:amazonses.com ~all
  Mail starts by itself once Resend has checked them. Run this again to see.
```

Run again on an app with nothing missing:

```
my-app: hosting, database, sign-in, mail
Everything is in place.
Checked: the site answers; setup check: no errors, no warnings
Live: https://my-app.vercel.app
```

On a live app that lacks something, the middle line is instead a list: each missing thing, and the command or the runbook section that adds it.

The wording is a starting point. The order, the numbering, the single yes and what each ending says are decided.

## How a run goes

1. **Tools.** The tools the app's packages need, each installed and at least the lowest version the stack knows. One missing or too old stops the run with the line that installs it. One not signed in: `launch` offers to run that tool's own sign-in, and the tool opens the browser. The tools run without the variables that would point them at another app: `VERCEL_ORG_ID` and `VERCEL_PROJECT_ID`, which Vercel's tool obeys before the folder's own link, `VERCEL_TEAM_ID`, which it adds to every request, `NEON_PROJECT_ID`, and `RESEND_API_KEY`, which replaces Resend's sign-in. `launch` passes each id itself.
2. **Look.** Every step looks at what exists and answers *done*, *to do* (a line for the list) or *only you* (what, where and why). The looks run in the steps' order, because one can need another's answer: the Vercel project says whether Production has a database, and that decides what the database step asks. A step that depends on something not made yet says *to do*. A list a service gives in pages is read to its end.
3. **Ask.** Everything it needs to know, before anything is made, so the owner can say yes and walk away until an *only you* step stops it. A question with one possible answer is not asked. The one thing asked later is Google's keys, because the address Google needs exists only once the Vercel project does.
4. **List, then one yes.** The list names the account it will use at GitHub, Vercel and Neon (Resend's tool cannot say whose it is), and every value it uses from the environment, by name: not one its owner said is not this app's. Anything but yes ends the run with nothing made.
5. **Do.** In order, and each step is looked at again right before it is done. An answer can take an hour, so after any question to the owner, the yes and the Enter among them, Vercel is read again too: what was done meanwhile is not done twice, a step that has become another one is shown before it is done, and an app that went live meanwhile, or was linked to a project that is live, is left as a live one is, below, which the run says once. A step that fails stops the run: it names the step, the tool's own message stays on the screen, and it says that running again carries on from there. An *only you* step waits for Enter, looks again, and can be skipped when the rest does not need it.
6. **Check.** The production address answers `/api/health`, asked with `HEALTH_TOKEN` where the app has one, because without it the route answers 200 and checks nothing; no package's check fails, the database's among them; and `stack doctor` has no error. Then "Live", or what is wrong. When it cannot read the token, it says that the database was not checked.

It exits 0 when no step is left, else 1. Google's keys, once skipped, and the app's own variables are notes, not steps left.

**Once production has run**, steps 1 to 7 only look. Nothing is written to Vercel, Neon or Resend, for Production or for Preview, and nothing is deployed: `launch` names each thing that is missing. A run that got as far as the deploy finished those steps before it, so what can be left of a launch is the first admin and the repository, and those it still does. It still links a folder that has no link, and asks Resend to check a domain that is not verified.

## The steps

| Order | Step | Package | Done when |
|---|---|---|---|
| 1 | Commit, and the Vercel project | infra | the folder has a commit and is linked |
| 2 | Google's keys, in an app that offers Google | auth | Production has both, or the owner skipped it |
| 3 | Neon project | db | the folder is linked (`.neon`) or `NEON_PROJECT_ID` names one |
| 4 | `seed` and `preview` branches | db | both exist, and `preview` was cut from `seed` |
| 5 | Mail domain and keys | notify | the sender's domain is verified in Resend, and Production and Preview each have a key |
| 6 | Settings | infra, from every package's list | every name on the list is set for its environments |
| 7 | Deploy | infra | production has run |
| 8 | First admin | auth | production has an admin |
| 9 | Repository | infra | `origin` has the main branch, and the Vercel project is connected to it |

**Commit.** A folder with no commit yet gets one, of everything Git does not ignore; its message is the builder's. A folder with commits and uncommitted changes, or on a branch other than the main one, stops the run when production has never run: what is deployed is always a commit on the main branch.

**Vercel project.** The list names the team when the owner has more than one. A folder that has an `origin` but no link (a second machine, a fresh clone) may belong to an app that is already live, so `launch` first looks in every account its owner has for the projects connected to that repository and offers those, each with its account when there is more than one, leaving out the Storybook one by its root directory. It asks even when there is only one, and asks which account the app is to be in only when none of them is this app's. With `--team` it offers that account's alone, unless that one has none. An account that does not answer is named before any question about the project, except the one the app is to be in, which has to. `--project` takes a project's name, or the name with its account as the question offers it.

**Google's keys.** An *only you* step that can be skipped: it shows the redirect address, from the domain Vercel gave the project, and takes the two values. Skipped, the app goes live without the Google button, and the ending says how to add the keys later.

**Neon project.** In `aws-us-east-1`, beside the region Vercel runs functions in by default, unless the owner says otherwise. The step writes the project's and the organization's ids to `.neon`, the file Neon's own tool keeps them in, which every app with the database already ignores; it pins no branch.

**`seed` and `preview`.** `stack neon seed` when there is no `seed`, then a `preview` cut from it when there is none. A `preview` that exists is used as it is: `launch` points Preview at it and never cuts it again, which would drop its data. One that was not cut from `seed` may be a copy of production, so it is not used: this becomes an *only you* step that names the branch and `stack neon reset-preview`.

**Mail domain.** The question offers an address on a domain already verified in Resend, when there is one. An address on a domain Resend does not know adds the domain and shows the records it wants. Every run asks Resend to check a domain that is not verified yet, because Resend stops trying after a while. `EMAIL_FROM` is the final address from the start, so nothing has to change when the domain is verified, and the rest of the run does not wait for it. Until then the owner can sign in on a preview, which needs no mail. A later run learns the address from `EMAIL_FROM` itself, read back from Vercel. In an app that stored it as a secret, `launch` says that it did not check the domain.

**Deploy.** Only when production has never run. What is uploaded is the commit, from a clean copy of it, and never this folder: Vercel's tool leaves out only what `.vercelignore` names. From the folder of an app in use it uploads changes that are not committed and files only the app ignores, and with no such file also `.env`, the file the runbook has the owner write production's URL to, the local database and the mailed sign-in links. When a production build is already going, `launch` waits for that one instead of starting another.

**First admin.** After the deploy, whose build creates the tables. It asks production's database whether anyone is an admin and stops there if so. Otherwise it makes the address an admin, adding the user when there is none. Production's URL comes from Neon and reaches that one child process in its environment, with the opt-in the build's migration uses; no file is written. It runs only against the project whose host is Production's `PRODUCTION_DATABASE_HOST`; otherwise the ending names the command.

**Repository.** Last, so that until production runs nothing but this command starts a build: a fix committed after a failed deploy is not also built by a push. It creates the repository, pushes, then connects it, and connecting builds nothing. It pushes only to a repository with no branches, so a run whose push failed is finished by the next one, and an `origin` that holds anything is never pushed to. It connects only a project that is connected to nothing, because the tool replaces a connection without asking; a project connected to another repository is left as it is and named. When Vercel cannot see the repository this is an *only you* step that can be skipped; the site is live by then, and the next run connects it.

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
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | auth, when the app offers Google | from its step | never | the owner's |
| `RESEND_API_KEY` | notify | its own | its own | a sending-only key, limited to the domain |
| `EMAIL_FROM` | notify | the same in both | | asked, can be read |
| `TOKEN_ENCRYPTION_KEY` | connections | its own | its own | made |
| The app's own | the app | asked before the first deploy | named | the owner's |

- "Can be read" is a Vercel setting whose value the project's members can look up in the dashboard. A person has to type `PREVIEW_SIGN_IN_SECRET` into a form, and give `CRON_SECRET` or `HEALTH_TOKEN` to a monitor. One of the app's own whose name has a public prefix, as `NEXT_PUBLIC_` is, is stored so too, because Vercel refuses it as a secret. Every other value is stored as a secret Vercel never shows again.
- "Made" is 32 random bytes, base64.
- The app offers Google when `src/lib/auth.ts` names `GOOGLE_CLIENT_ID`.
- The app's own are the names in `.env.example` outside the stack's blocks. Before the first deploy `launch` asks for each that Production lacks, without showing what is typed; Enter skips it. It asks no more once production has run. The ending names each one Production or Preview lacks as a note, not as something left, because only the app knows which it can do without. A Preview value is never asked for: a preview does not get production's keys, and whether it has its own is the owner's choice.
- A variable that exists for an environment is left alone, whatever it holds, and `stack doctor` reports what is wrong with it. `launch` reads back three values, all stored so that they can be read: `EMAIL_FROM`, `PRODUCTION_DATABASE_HOST`, and `HEALTH_TOKEN`, which it sends only to the production address. It asks Vercel for each by itself, never with `vercel env pull`, which writes every value to a file.

## Rules every step keeps

- **What the app is linked to is the only claim.** Git's `origin`, `.vercel/project.json`, and `.neon` or `NEON_PROJECT_ID`. When the app is not linked and the service already has something by the name `launch` would use, it asks: use that one, or choose another name. It looks before it creates, because the tools do not tell: `vercel project create` reports success for a name that is taken, and `neon projects create` makes a second project.
- **An app with a database is never given a second one.** When Production has a database URL and the folder names no Neon project, `launch` asks which project it is and creates none. `PRODUCTION_DATABASE_HOST` is written before either URL, so a run cut short between them can go on; when Production has a URL and that host is missing or is not the linked project's, `launch` writes no database setting and stops.
- **`NEON_PROJECT_ID` left over from another app.** Every `stack` command reads the project from `.neon` first and from the variable when there is no such file, as Neon's own tool does; when both are there and differ, it says which one it used, and `stack neon seed` and `stack neon reset-preview` stop instead, because they delete branches. In an app with no `.neon`, `launch` shows the name of the project the variable points at and asks whether it is this app's.
- **Previews never touch production.** The checks `stack neon seed` and `reset-preview` make today hold on this path too: no database URL is written for Preview that resolves to production's endpoint.
- **A step's environment stays its own.** The database commands set `DATABASE_URL` in the process they run in; a step that does so runs in a child process.
- **What a failed run leaves behind is named.** A Resend key whose value never reached Vercel cannot be used or read again; the next run makes another and says which one to delete.

## What a package brings

`StackPackage` gains one optional entry for `launch`, loaded only when it runs. It holds three things, each optional:

- **tools:** the program, how to install it, its lowest version, how to tell that it is signed in, and the arguments that sign in;
- **variables:** the name, the environments, whether it can be read, and where the value comes from: made, asked, or a step's result;
- **steps:** a name, whether it goes before the settings or after the deploy, *look* and *do*.

Infra runs the packages in the order the `stack` command already composes them, with a step that asks while it runs, as Google's does, ahead of those that do not. A step's result reaches the variables that name it, and nothing else. `@wwchen/stack-notify` imports no stack package, so its part is plain data and functions with the shape written out, as its doctor's check is.

The command's context gains a way to ask a question, with an answer that can be hidden, and tests replace it as they replace `exec`.

## Answering up front

Every question has an option: `--repo`, `--team`, `--project`, `--neon-org`, `--neon-project`, `--region`, `--mail-from`, `--admin` and `--yes`. A secret has none, because arguments are visible to other programs: it is read from the variable of the same name in `launch`'s own environment, and the list says so before the yes, because it may be another app's. With no terminal, `launch` asks nothing and opens no browser: it lists what it still needs, or what only the owner can do, and exits 1. While it is open which project that Vercel has is this app's, `--project` is all it lists, because what else is needed depends on it: a live app needs no sender and no admin.

## Constraints

- Lowest versions: `vercel` 69.10.0, `neonctl` 9.23.0 and `resend-cli` 2.36.0, those this design was checked against, and `gh` 2.6.0, the first with every option `launch` gives it.
- The tools run through the context's `exec`, with an argument array and never a shell.
- Neon's free plan and Resend's have limits on projects, domains and mail. A refusal is the tool's own message; `launch` does not count for them.
- An app that never runs `stack launch` changes in two ways: the database commands read `.neon` before `NEON_PROJECT_ID`, as the rule above says (it has that file only if someone linked the folder with Neon's own tool), and an app whose migrations journal is empty reports `migrations: current`. An upgrade needs no codemod.

## Testing

- Every step against fakes of the four tools that keep state, so "run it again" is a test of each step: a second run makes nothing.
- Each run cut short after each step, then run again to the end: one repository, one Vercel project, one Neon project, one value of each variable.
- A run cut short after the settings and before the deploy: the next one deploys.
- An app that is already live: linked and complete; linked with settings missing; live with no `.neon`; and a fresh clone with neither link, whose Vercel project has another name. In each, nothing is created, set or deployed at any service.
- Another app's ids and keys exported (`VERCEL_ORG_ID` with `VERCEL_PROJECT_ID`, `VERCEL_TEAM_ID`, `NEON_PROJECT_ID`, `RESEND_API_KEY`): nothing reaches that app.
- Every file Git ignores present in the folder: the upload holds the commit's files and no other.
- A name already taken at each service; a `preview` cut from production; a repository created whose push failed; a project connected to another repository; an app in a subfolder.
- A database that is down: the ending does not say "Live".
- No secret in any argument list, in anything printed, or in any file, across a whole run.
- The three kinds from the template: each is asked only about its own packages.

**On real accounts.** This design rests on the tools' help and documentation, and on running `vercel`, `neon` and `resend` against stand-in servers on one machine; none has been run on an account. The tests' fakes answer as those runs did. After the release that carries `launch`, its owner creates the three apps from the template and launches each from their own terminal, which gives the roadmap's counts. What to watch for: whether Resend makes a domain-limited key for a domain that is not verified yet (if not, the key is sending-only without the limit), what `vercel git connect` says when it cannot see the repository, that connecting a repository builds nothing, whether `gh`'s sign-in may push the template's workflow files, and the shape of each tool's JSON. Until that run the runbook keeps the steps by hand as they are, below `launch`.

## Documentation

- The runbook's §1 to §3 and §5 open with `stack launch`, and keep each step by hand as the way to do one thing alone.
- Copier's message after a copy names the command.
- Each package's README lists what it brings to `launch`; infra's describes the command.
- The roadmap: project 3's line, and the table and counts once the three apps have been launched.

## Left to the builder

The exact types and file layout; the wording of questions and messages; the JSON each tool returns; how long to wait for the site to answer; how a skipped step shows in the list; and whether `seed` and `preview` are one step or two.
