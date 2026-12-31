# Runbook

Operating the stack: standing up an app's database and Vercel project, and releasing the stack itself. Commands take the app's Neon project from the folder's `.neon` (which `stack launch` writes), and from `NEON_PROJECT_ID` (Neon console, Project settings) when there is no such file. Nothing in the repository names a project, domain or key.

## 1. Create an app

`pnpm exec stack launch` takes an app from the files the template leaves to a live, checked address. It does each step it can: the first commit, the Vercel project, the database, the mail keys, the settings, the first deploy, the first admin and the private GitHub repository, as far as the app's packages need them. It lists what it will do and makes nothing until you type `y`. This section is the whole path. From "What Copier asks" on, and in the steps of §2, §3 and §5, each step is there to do one thing alone. `launch` is tested against stand-ins for the four services, and no launch has run on real accounts: where it goes wrong, do that step by hand.

### Once per machine

- [Node 24](https://nodejs.org), pnpm (`corepack enable` gives it), [uv](https://docs.astral.sh/uv/) (for `uvx`) and Git. Where the system's own Node needs it, run `corepack enable` and the installs below with `sudo`.
- Git knows who commits: `git config --global user.name "Your Name"` and `git config --global user.email you@example.com`. Use an email that is on your GitHub account, and connect that GitHub account to Vercel in [your account's settings](https://vercel.com/account/settings/authentication): on Vercel's Hobby plan, a commit is built only when Vercel can match its author to the account's owner, and `launch`'s deploy sends the author too.
- An account at GitHub and at Vercel. An app with a database needs one at Neon. An app with mail needs one at Resend, and a domain whose DNS records you can edit.
- The tools. `launch` asks only for those the app needs: `neon` with a database, `resend` with mail.

```sh
# GitHub's tool, gh 2.6.0 or later: https://github.com/cli/cli#installation has the line for your system
npm install --global vercel@latest        # 69.10.0 or later
npm install --global neonctl@latest       # 9.23.0 or later; the command is `neon`
npm install --global resend-cli@latest    # 2.36.0 or later
```

- Sign each in. `launch` also offers to do this when it finds one signed out. The `workflow` scope lets `gh` push the app's CI files.

```sh
gh auth login --web --git-protocol https --scopes workflow
vercel login
neon login
resend login
```

### From nothing to a live address

For the first launch on a machine, take a site with no database, sign-in or mail: it needs only GitHub and Vercel, and shows that both work before any database or key exists.

Run Copier outside any other repository: an app in a subfolder of one is not taken live.

```sh
uvx --from copier==9.19.1 copier copy --trust gh:wwchen/bootstrap-stack my-app
cd my-app
pnpm exec stack launch
```

- **What it asks before the list:** the Vercel account (your personal one counts as one) and the Neon organization, when you have more than one; in an app with mail, the address mail is sent from (one on a domain verified in Resend is offered when there is one); in an app with sign-in, the first admin's email; and a value for each variable of the app's own in `.env.example` (a new app has none). A name already taken at a service is asked about, and is never taken over on its own.
- **The yes.** It lists what it will do and asks `Go ahead? [y/N]`. The line at the top names the account it uses at GitHub, Vercel and Neon.
- **What it asks after the yes.** An app with Google sign-in is shown the redirect address to register [at Google](https://console.cloud.google.com/auth/clients) and asked for the client ID and secret; Enter goes on without Google. When Vercel cannot see the new repository, it shows where to allow that and waits for Enter.
- **A new mail domain.** It adds the domain to Resend and ends with the DNS records to add. The site is live, but until Resend has checked them it mails nothing, so nobody can sign in by mail; run `launch` again to see.
- **The end** is one of these, and then this page's address when a line above it names `docs/runbook.md`:
  - Live, with nothing left: `Checked: the site answers; …` and `Live: https://…`. Exit 0.
  - Live, but not finished: `Live: https://…, but not finished.` and a `Still to do:` list. Exit 1.
  - A step that failed: `✗` with the step's name and why. `Run this again to carry on from here.` follows when the step could not be done; one that ran and left its work undone says `it ran, and "…" is still to do.` instead. Exit 1.
  - A check that failed: its reasons, such as `database check: db is down`, and no `Live:` line. Exit 1.
- **Running it again** is safe: it does what is missing. If the first deploy fails to build, fix it, commit, and run it again. If Vercel says that it couldn't match the commit's author to a Vercel account, or that the author has no access, set the email and connect the account as under "Once per machine", make a commit that has the right author (`git commit --allow-empty -m "chore: deploy"`), and run it again: the same commit is blocked again. It never changes a variable Vercel already has, so before the first deploy delete a mistyped one in Vercel and run it again. A mistyped sender is more than one variable, because the two Resend keys are limited to its domain and a key that Vercel has is not made again: delete `EMAIL_FROM` and `RESEND_API_KEY`, in Production and in Preview, and the two keys in Resend, then run it again. Delete the domain in Resend only when the run added it, it is the wrong one, and no other app sends from it. Once the app is live, `launch` sets nothing: after the same deletions, follow §5.

For a run with no terminal, the questions have options, and each secret is read from the variable of its name. Three things have no option and need a terminal: choosing "None of these" where a question offers it, another name for the Neon project when the app's is taken, and pressing Enter after something only you can do. More in [`@wwchen/stack-infra`'s README](../packages/infra/README.md#stack-launch).

To work on the app on this machine:

```sh
cp .env.example .env           # fill in names listed there; never commit .env
pnpm exec stack dev-setup      # an app with a database: your own branch of it
pnpm exec stack user:create you@example.com --admin   # an app with sign-in: without a user there, nobody can sign in locally
pnpm dev
```

### What Copier asks

Copier asks which packages the app starts with: `database` (Postgres on Neon, `@wwchen/stack-db`), `sign_in` (asked only with a database), `mail` (asked only without sign-in, which brings it), then `sign_up` (anyone may create an account, not only the users an admin adds), `google_sign_in` and `connections` (connected accounts, `@wwchen/stack-connections`; each only with sign-in) and `cron_route`. `database`, `sign_in` and `cron_route` default to yes; `mail`, `sign_up`, `google_sign_in` and `connections` to no. The app's `package.json` lists the packages it has: add or drop one there, then run `pnpm exec stack sync`. Dropping one also means setting its answer to false in `.copier-answers.yml` (`database` for `@wwchen/stack-db`, `sign_in` for `@wwchen/stack-auth`, `mail` for `@wwchen/stack-notify`, `connections` for `@wwchen/stack-connections`), or the next `copier update` writes its scaffold-once files again; and when `@wwchen/stack-auth` goes, `authSettings` and its import go from `stack.config.ts`, because `stack` refuses settings for a package `package.json` does not list. An app without a database skips §2 and the database variables in §3.

Copier's tasks run `git init` on `main` (unless the folder is already in a repository), install dependencies, and run `stack sync`, which writes the stack's blocks, the files its packages own (recorded in `stack.files.json`) and the generated modules in `src/stack/`. `AGENTS.md` ships with Next's own agent rules block, so the first `next dev` leaves it as committed; `stack launch` makes the first commit and the repository. By hand: commit everything, then `gh repo create my-app --private --source . --remote origin` and `git push -u origin main`. A `gh` sign-in without the `workflow` scope cannot push the app's workflow files (`gh auth refresh --scopes workflow`).

Every app has a `stack.config.ts`, its own to edit. `pnpm exec stack sync` writes what the running app needs of it into `src/stack/settings.ts`: run it after each change and commit both, or `stack check` fails in CI. It gives:

- **`coreSettings({ allowedOrigins })`,** in every app: the other origins its pages load from, by kind, as in `images: ["https://images.example.com"]`. The `Content-Security-Policy` refuses every origin that is not there on a production build and on a preview. `pnpm dev` sends no policy, so an image or a script that loads there proves nothing: look at the page on the pull request's preview before merging. An origin under `scripts` can run any script in the app, with the rights of the person on the page: list only one whose every script you trust. The kinds and what an entry may be are in [`@wwchen/stack`'s README](../packages/stack/README.md#other-origins).
- **`authSettings({ auth, … })`,** in an app with sign-in: `signInPath`, the sign-in page's address (`/sign-in` unless set); `publicPaths`, the pages anyone may see, each with everything under it, pages added later included; and `assume`, whether admins may act as other people and where signing in without mail is on. What each opens is in `@wwchen/stack-auth`'s README: [the address and the public pages](../packages/auth/README.md#the-sign-in-pages-address-and-the-pages-anyone-may-see), and [`assume`](../packages/auth/README.md#assume-roles-view-as-a-user-impersonate-sign-in-without-mail).

## 2. Neon: project, `seed` branch, shared `preview` branch

In an app with a database, `stack launch` does this section: it creates the Neon project in `aws-us-east-1` (`--region` names another), writes its id to `.neon`, builds `seed`, cuts `preview` from it, and sets `DATABASE_URL`, `DATABASE_URL_UNPOOLED` and `PRODUCTION_DATABASE_HOST` on Vercel. It never cuts a `preview` again (one that was not cut from `seed` it leaves to you to replace), and never gives a second database to an app that has one. Your dev branch is `stack dev-setup`'s. The steps below do one thing alone; an app that is live with no database gets one by steps 1 to 3, "The shared `preview` branch", the database variables in §3 and a deploy.

For an app with a database (`@wwchen/stack-db` in `package.json`). An app without one has no Neon project, no `seed` and no migrations to run, and `stack vercel-build` runs no migrate step.

1. Create a Neon project for the app. Production lives on its default branch, whatever it is named (Neon calls a new project's `main`): every `stack` command that means production (the parent of `seed`, the host `with-neon` and `dev-setup` refuse) finds it by Neon's default flag, never by name.
2. Name the project for the commands. Each reads it from the folder's `.neon`, which Git ignores, and from `NEON_PROJECT_ID` when there is no such file. Write `.neon` by hand, as `{"projectId": "<the project's id>"}`, with the id from the Neon console (the project's Settings). Do not run a bare `neon link` for it: that pins production's branch in `.neon`, which Neon's tool then takes for every command that names none, and writes production's database URLs into `.env` or `.env.local`. Also set `PRODUCTION_DATABASE_HOST` (production's direct host, without `-pooler`) so local tooling and `stack vercel-build` can refuse it.
3. `pnpm neon:seed` (`stack neon seed`; apps made before 0.2.1 call it `db:seed`) rebuilds the **`seed` branch** from scratch. Dev and preview branches are cut from `seed`, never from production, so other people's data never reaches a laptop or a preview.
   - It builds the new seed as `seed-next` (a schema-only branch of production when Neon supports it, else a normal branch) and empties it: every schema except Postgres's own and the Data API's `auth`/`pgrst` is dropped with everything in it (`public`, drizzle's journal, Neon Auth's `neon_auth` users), and every large object is unlinked. Then it migrates from nothing, runs the app's `db/seed.ts`, and only then swaps `seed-next` in for `seed`. So `seed` is exactly the migrations plus the fixtures.
   - `auth` and `pgrst` are kept by name, so it refuses if either holds a table, sequence, materialized view or foreign table: keep the app's own tables out of those two schemas.
   - On any failure before the swap, `seed-next` is deleted, so a half-built branch never holds production data under the name `seed`. If that delete fails too, the command prints **`DELETE seed-next BY HAND — it may hold production data`**: run `neon branches delete seed-next` straight away.
   - If the swap itself fails (deleting the old `seed`, or renaming), `seed-next` is already clean and is left in place; the command prints the `neon branches delete seed` / `neon branches rename seed-next seed` that finishes it.
   - Neon will not delete a branch that has children. If `seed` has dev or preview branches, the command lists them and stops. Delete them (`neon branches delete <name>`), re-run, then re-create them (`stack dev-setup`, `stack neon reset-preview`). It never deletes them itself.
4. `stack dev-setup` creates your `dev/<os-user>` branch from `seed` and migrates it. `stack with-neon <command>` runs a command against it. `with-neon`, `dev-setup` and `user:create` refuse a `NEON_DEV_BRANCH` that is not a dev branch: `seed`, `seed-next`, `preview`, `production`, or whatever the default branch is called.
5. `pnpm exec stack user:create you@example.com --admin` adds you on your dev branch (it finds the branch as `with-neon` does), so you can sign in locally. Locally, sign-in links are not mailed: they land in `.magic-links.log` at the app's root.
6. `pnpm exec stack user:role someone@example.com admin` (or `user`) changes an existing user's role the same way. An unknown email is an error, and demoting the last admin is refused; either way nothing changes. `pnpm exec stack user:remove someone@example.com` removes a user, with their sessions and linked accounts, the same way; an unknown email is an error, and removing the last admin is refused.
7. `pnpm exec stack run scripts/<name>.ts [args]` runs one of the app's scripts with Node's type stripping and the same database `user:create` uses: your dev branch, then `.env` for whatever is still unset; `ENV_FILE=<file>` is the deliberate opt-in, production included. Arguments and exit code pass through.

**No Neon at hand:** `pnpm exec stack dev --pglite` serves PGlite (the app's own `@electric-sql/pglite` and `@electric-sql/pglite-socket` devDependencies) on a free loopback port with its data in `.local-db/` (git-ignored), runs the migrations, runs `db/seed.ts` the first time, and starts `next dev` against it with `DATABASE_URL_UNPOOLED` empty, so a Neon URL in `.env` is never used. The server stops when `next dev` does. PGlite serves one connection, so nothing else can use that database meanwhile. Delete `.local-db/` to start again from the seed. Plain `stack dev` is `next dev` on your dev branch.

### The shared `preview` branch

A build step cannot change the `DATABASE_URL` a preview deployment uses at runtime, so v1 uses **one shared `preview` branch**, cut from `seed`, for every preview deployment.

1. `stack neon reset-preview --set-vercel` (re)creates `preview` from `seed` and writes its pooled URL as `DATABASE_URL` and its direct URL as `DATABASE_URL_UNPOOLED` into the linked Vercel project (`vercel link`), **Preview only**, as sensitive variables. It prints neither URL. It refuses if either URL is production's endpoint, or if a Preview variable it would replace is shared with another environment (keep Preview's database variables its own). Each value is read in full before `vercel env add` starts: a command piped into `vercel env add` can store an empty value, because it reads stdin before the value arrives.
2. Without `--set-vercel` it prints the pooled URL instead: add it in Vercel as `DATABASE_URL` scoped to **Preview** only (and the direct URL as `DATABASE_URL_UNPOOLED`). Never give Preview the production URL.
3. `stack vercel-build` migrates `preview` at build time. It refuses when either of a preview's database URLs (`DATABASE_URL` or `DATABASE_URL_UNPOOLED`) points at production's endpoint, pooled or direct host, and refuses any preview build where `PRODUCTION_DATABASE_HOST` is not set (§3).
4. Re-run `stack neon reset-preview` to throw away preview data and start from `seed` again.

### Signing in on a preview

`preview` holds only `db/seed.ts`'s fake users. In an invite-only app sign-in never creates a user: an email that is not a user is sent nothing and shown no error (the anti-enumeration guard), so your own email silently gets no link. In an app that opens sign-up, your link creates your account, with the role `user`. To be a user there in an invite-only app, or an admin in either, add yourself to `preview`:

```sh
pnpm exec stack user:create you@example.com --admin --preview
```

- `--preview` finds the `preview` branch through the Neon CLI, as `with-neon` finds your dev branch. It refuses when `DATABASE_URL` or `ENV_FILE` is also set, when there is no `preview` yet, and when `preview` is production's endpoint. `stack user:role <email> <admin|user> --preview` changes a role there.
- Only your own email: other people's data stays out of previews.
- `stack neon reset-preview` re-cuts `preview` from `seed` and drops the row: add it again after each reset.
- Then ask for a link on the preview. Previews run with `NODE_ENV=production`, so it is mailed through Preview's own `RESEND_API_KEY` and `EMAIL_FROM` (§3), and it points at the deployment's own URL as long as Preview leaves `APP_URL` unset (the stack derives it from `VERCEL_BRANCH_URL`, else `VERCEL_URL`).

**Without mail.** A preview can also sign you in with no mail, as a user that already exists on `preview` (it never creates one, even in an app that opens sign-up). With `assume.signInWithoutMail.preview` at its default, `"secret"`:

1. Set `PREVIEW_SIGN_IN_SECRET` for Preview (§3) and redeploy. Without it, or with fewer than 32 characters, signing in without mail is off on previews.
2. On the preview's sign-in page, the form "Email (without mail)" takes the email and the secret and signs you in.
3. For a test or a script, `POST /api/auth/without-mail` with the secret in a header. The `303` it answers points at a single-use sign-in link, so follow the redirect and keep the cookies:

```sh
# Behind Deployment Protection, also send -H "x-vercel-protection-bypass: <Protection Bypass for Automation secret>".
curl -sS -L -c cookies.txt \
  -H 'content-type: application/json' \
  -H "x-preview-sign-in-secret: $PREVIEW_SIGN_IN_SECRET" \
  -d '{"email":"you@example.com","next":"/"}' \
  https://<the-preview-url>/api/auth/without-mail
```

To a JSON caller the route answers `404` for every refusal (an unknown email, a wrong secret, a body that is not `application/json`) and wherever signing in without mail is off, so it does not announce itself; the sign-in page's form gets a `303` back to the page with `?failed=<code>` instead, and a `404` where signing in without mail is off. A preview behind Deployment Protection also needs Vercel's Protection Bypass for Automation: send its secret in the `x-vercel-protection-bypass` header. It is refused in production by type and at runtime, and on any database that is production's endpoint or cannot be told apart from it (a remote database with `PRODUCTION_DATABASE_HOST` unset or not a host, or a `DATABASE_URL` whose query names its host). In development it needs no secret. A production build run on your machine (`next start`) with no `VERCEL_ENV` counts as production, so signing in without mail is off there and impersonation is production's `"see"` by default, even against a local database; run it with `VERCEL_ENV=development` for development's settings. Every use is recorded in `assume_event`.

**Acting.** An admin on a preview, or in any environment the settings allow, can view the app as a user or impersonate a user from the picker in the header; the banner says so and `Back to me` ends it. See [`@wwchen/stack-auth`](../packages/auth/README.md#assume-roles-view-as-a-user-impersonate-sign-in-without-mail).

## 3. Vercel: environments and secrets

For a new app `stack launch` does this section: it commits a folder that has no commit, creates the Vercel project with the Next.js framework, sets Production's and Preview's variables, each secret with its own value in each, deploys the commit to production from a clean copy of it, and creates the GitHub repository and connects it, so a push to `main` deploys. It leaves Deployment Protection, custom domains and the Storybook project to you. The steps below do one thing alone.

### `stack launch` on an app that is live

An app is live once its Vercel project has a production deployment that is ready, whoever made it. From then on `launch` changes none of the app's settings, database or keys and deploys nothing itself: it lists what is missing under `Still to do:` and exits 1. With nothing missing it says `Everything is in place.`, checks the site and exits 0 when the check passes. A missing Google key pair, or one of the app's own variables, is a note and not something left. What it may still do, after the same one yes:

- link a folder that has no link (a fresh clone, a second machine): `.vercel/project.json`, and `.neon`;
- put the app in its repository: create a private one or use an empty one, push, and connect it to a Vercel project that is connected to nothing (a push to an empty repository that Vercel is already connected to starts a production build);
- make the first admin while production has none.

It also asks Resend to check a mail domain that is not verified, and offers to sign in a tool that is signed out; neither waits for that yes.

### Undoing a launch

Nothing does this for you. Delete only what this launch made. A project, database or repository that was there before stays, and then only the folder's part (step 6) applies to it. In this order, so that nothing is left running:

1. **Vercel:** delete the project (the project's Settings, General, Delete Project), and the Storybook project if you made one. The site, its crons, its variables and its connection to the repository go with it, and this cannot be undone.
2. **Neon:** delete the project. **This deletes the data:** production, `seed`, `preview` and every dev branch. Neon can recover a deleted project for 7 days.
3. **Resend:** delete the keys `my-app production` and `my-app preview` (API Keys). Delete the domain, and its DNS records, only if no other app sends from it.
4. **GitHub:** delete the repository (its Settings, Danger Zone), if you do not want the code there.
5. **Google:** delete the client, if you made one.
6. **The folder:** `rm -rf .vercel .neon`, and `git remote remove origin` if you deleted the repository. A later `launch` stops on a link to something that is gone.

### Creating the project

Create the project with `vercel link` in the app's folder. It connects the GitHub repository only if Vercel's GitHub app can see it: a new private repository is often outside the repositories the app was granted, and `vercel link` then says "Failed to connect". Grant the app access to the repository (GitHub, Settings, Applications, Vercel, Repository access) and run `vercel git connect`. Until then deploy from your machine (below).

### Deploying from your machine

`vercel deploy` (a preview) and `vercel deploy --prod` upload the app's folder, changes you have not committed included, less what `.vercelignore` names, and never read `.gitignore`: `stack sync` writes the stack's `.gitignore` blocks into `.vercelignore`, so no `.env*` file but the example and no local database goes up, and a file only the app ignores goes in both by hand. To deploy the commit and nothing else, as `launch` does, deploy a clean copy of it (`--prod` for production, without it for a preview):

```sh
git worktree add --detach ../my-app-deploy HEAD
mkdir ../my-app-deploy/.vercel && cp .vercel/project.json ../my-app-deploy/.vercel/
vercel deploy --prod --cwd ../my-app-deploy
git worktree remove --force ../my-app-deploy
```

### An app in a subfolder of its repository

`launch` does not take one live. Run `vercel link` in the app's folder, set the project's Root Directory to that folder (the project's Settings, Build and Deployment), connect the repository (Settings, Git), and set the variables below from the app's folder. A push to `main` then deploys. The CLI reads `.vercelignore` only in the folder it uploads: to deploy from your machine, from the repository's root, the root needs a copy of the app's.

### The variables

Production variables are the names in `.env.example` (the blocks of the packages the app has): `DATABASE_URL`, `DATABASE_URL_UNPOOLED` and `PRODUCTION_DATABASE_HOST` (with a database), `BETTER_AUTH_SECRET` (with sign-in), `RESEND_API_KEY` and `EMAIL_FROM` (with mail), `CRON_SECRET`, `HEALTH_TOKEN`, plus `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` when the app offers Google sign-in. Leave `APP_URL` unset on Vercel: production derives it from the project's production domain (`VERCEL_PROJECT_PRODUCTION_URL`, a custom domain once one is added), so the first deploy boots before anyone knows the domain. Set it only to send sign-in links to another address. `vercel.json` is the app's: keep its `"framework": "nextjs"` (it overrides the Vercel project's framework preset, which an existing project moved onto the stack may still have set to "Other"), its `installCommand` and `buildCommand` (`pnpm exec stack vercel-build`), and add a cron per scheduled job. An app made before this line was in the template adds it by hand: `copier update` never rewrites `vercel.json`.

To set one by hand, run `vercel env add` in the linked folder and paste the value at its prompt. A variable reaches the site at the next deploy.

```sh
vercel env add BETTER_AUTH_SECRET --environment production --sensitive
vercel env add BETTER_AUTH_SECRET --environment preview --sensitive --yes
```

`--sensitive` stores a secret Vercel never shows again; `--no-sensitive` one the project's members can read in the dashboard. "Made" below is `openssl rand -base64 32`, run once for each environment.

| Variable | Production | Preview | Store as |
|---|---|---|---|
| `CRON_SECRET`, `HEALTH_TOKEN` | made | made, another | `--no-sensitive` |
| `BETTER_AUTH_SECRET`, `TOKEN_ENCRYPTION_KEY` | made | made, another | `--sensitive` |
| `PREVIEW_SIGN_IN_SECRET` | never | made | `--no-sensitive` |
| `DATABASE_URL` | `neon connection-string --pooled` | set by `stack neon reset-preview --set-vercel` (§2) | `--sensitive` |
| `DATABASE_URL_UNPOOLED` | `neon connection-string` | set by the same | `--sensitive` |
| `PRODUCTION_DATABASE_HOST` | the host in `neon connection-string`, in Development too | the same | `--no-sensitive` |
| `RESEND_API_KEY` | a key (§5) | another key | `--sensitive` |
| `EMAIL_FROM` | the sender (§5) | the same | `--no-sensitive` |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | both or neither, from Google | never | `--sensitive` |

For the `neon` commands, add `--project-id "$NEON_PROJECT_ID"` in a folder with no `.neon`.

**`PRODUCTION_DATABASE_HOST` goes in all environments** (Production, Preview and Development): production's direct host, without `-pooler`. It is not a secret. It is what lets `stack vercel-build` refuse a preview whose database is production, and a preview build with it unset is refused.

**Don't use the Neon Vercel integration's preview branches.** The integration creates a branch for each preview from production, so it copies production's data into it, and sets the preview's `DATABASE_URL` to that branch. Set Preview's `DATABASE_URL` yourself, from `stack neon reset-preview` (§2).

**Preview gets its own secrets**, so a preview can never act on real people's connected accounts or decrypt production tokens:

- its own `BETTER_AUTH_SECRET`, and with `@wwchen/stack-connections` its own `TOKEN_ENCRYPTION_KEY` (the key the app uses to encrypt third-party tokens at rest; never production's);
- **no production third-party keys**: no production service credentials, no provider OAuth secrets. Vercel previews run with `NODE_ENV=production`, so the mailer needs Resend there too: give Preview its own Resend API key (it may send from the same verified domain), not production's;
- Preview `DATABASE_URL` pointing at the `preview` branch only;
- with sign-in, `PREVIEW_SIGN_IN_SECRET` for Preview only, when the app lets people sign in without mail on a preview (`assume.signInWithoutMail.preview` is `"secret"`, the default): at least 32 characters, e.g. `openssl rand -base64 32`. Never set it for Production: it signs in as anyone, which production never allows, and `stack doctor` errors when it targets Production.

**Deployment Protection**: keep it on for Preview deployments (Project settings, Deployment Protection), so previews are not publicly reachable.

### Checking the setup: `stack doctor`

`pnpm exec stack doctor`, in the linked app, audits the Vercel project and changes nothing. It is `@wwchen/stack-infra`'s command (listed in `package.json`), and each package the app composes adds its own checks to it. It reads each variable's metadata (name, type, environments, git branch, the integration's `configurationId` and comment), never a value, prints its findings errors first, and exits 1 when there is an error.

| Severity | Finding |
|---|---|
| error | the framework preset is not Next.js and `vercel.json` sets no `"framework": "nextjs"` (a note when `vercel.json` overrides a wrong preset) |
| error | the Neon Vercel integration is creating per-preview-branch database variables (copies production's data into previews) |
| error | `PRODUCTION_DATABASE_HOST` missing from Production or Preview (a warning for Development) |
| error | Preview has no `DATABASE_URL` |
| warning | one variable serves both Production and Preview for `BETTER_AUTH_SECRET`, `CRON_SECRET`, `RESEND_API_KEY` or `GOOGLE_CLIENT_SECRET`, or, with `@wwchen/stack-connections`, `TOKEN_ENCRYPTION_KEY` |
| warning | with `@wwchen/stack-connections`, no `TOKEN_ENCRYPTION_KEY` targets Production, so the first connect there fails (silent when Vercel's list of variables was truncated) |
| warning | Production has no `DATABASE_URL_UNPOOLED`, so migrations run through the pooler |
| error | with sign-in, `PREVIEW_SIGN_IN_SECRET` targets Production |
| warning | with sign-in, `assume.signInWithoutMail.preview` is `"secret"` and no `PREVIEW_SIGN_IN_SECRET` targets Preview: signing in without mail is off on previews (silent when Vercel's list of variables was truncated) |
| warning | with sign-in, `assume.signInWithoutMail.preview` is `true`: anyone who reaches a preview signs in as anyone, behind only Deployment Protection |

Whether Preview's `DATABASE_URL` is production's database can only be told from its value, so the doctor leaves that to `stack vercel-build`, which refuses it at build time. Run it after any change to the project's settings or variables, and before an app's first deploy.

### First admin (production)

In an invite-only app sign-in never creates a user, so production's first admin is added from your machine, on purpose. `stack launch` does it after the first deploy, and on a later run while production has no admin. By hand:

```sh
# `neon connection-string` with no branch named uses the default branch: production. In the app's folder it finds the project in `.neon`; with no such file, add --project-id "$NEON_PROJECT_ID".
printf 'DATABASE_URL=%s\n' "$(neon connection-string)" > .env.production-admin
ENV_FILE=.env.production-admin pnpm exec stack user:first-admin --check   # prints yes or no: is there an admin?
ENV_FILE=.env.production-admin pnpm exec stack user:first-admin you@example.com
rm .env.production-admin
```

`ENV_FILE` is the deliberate opt-in: local tooling refuses production's database without it, and with it the command uses that file instead of your dev branch. `.env*` is git-ignored and left out of a deploy; delete the file anyway. `user:first-admin` makes the address an admin only while nobody is one, adding the user or changing their role; with an admin there, it changes nothing. In an invite-only app everyone else is added with `user:create` the same way, or by an admin through the app. A second admin is `ENV_FILE=.env.production-admin pnpm exec stack user:create them@example.com --admin`, or, for someone who is a user already, `ENV_FILE=.env.production-admin pnpm exec stack user:role them@example.com admin`; make the file again for it, and delete it after.

In an app that opens sign-up, the owner can also sign up on the production site like anyone else; `user:first-admin` then gives that account the role.

### Open sign-up

An app opens sign-up with `signUp: { open: true }` in `src/lib/auth.ts` (a new app, by answering Copier's `sign_up` question yes). Then anyone gets an account by opening a link mailed to their address, or with Google for an address Google reports verified, and the mail that brings is counted and capped. The option, its two caps and the `sign_up_limit` table it needs are in [`@wwchen/stack-auth`'s README](../packages/auth/README.md#open-sign-up).

- **Who a session lets in.** With sign-up open anyone can sign in, as a `user`, so every page, route handler and server action that asks only for a session is anyone's. What reaches more than the signed-in person's own rows asks for the role (`auth.requireAdmin()`, `auth.gate({ admin: true })`) or names the owner in its query, in every app that opens sign-up and before an existing app does ([`upgrading.md`](upgrading.md), "Opening sign-up in an existing app").
- **`linksPerDay` against the mail plan.** `linksPerDay` (default 50) is how many sign-in links the app mails in a UTC day before it stops mailing addresses with no account. It counts every link, those of members (people with an account) included, so set it below the daily quota of the app's Resend plan, less what other apps sharing that plan send (§7), and raise it with the plan: `signUp: { open: true, linksPerDay: 80 }`.
- **What a pause looks like.** Once the day's count reaches `linksPerDay`, the sign-in page answers every request for a link with "New accounts by email are paused until tomorrow. If you already have an account, sign in as usual." above the form, until the next UTC day. A visit that has asked for no link does not show it, because the page reads the count only after a request; opening `/sign-in?sent=1` shows it without asking for one. A new person is mailed nothing meanwhile; members still get their links, and Google still creates accounts. The request that reached the cap writes one warning to the server's log (the deployment's runtime logs in Vercel): `Sign-up: the day's cap of 50 sign-in links is reached; addresses with no account get no link until the next UTC day.`, with the app's own cap in place of 50. A pause most days means the cap is below what the app needs, or someone is using up the count.
- **Removing an account.** `stack user:remove <email>` removes a user, with their sessions and linked accounts, from your machine as in "First admin (production)": `ENV_FILE=.env.production-admin pnpm exec stack user:remove someone@example.com`. Remove an account that asks for links to spend the app's mail: one address can be mailed `linksPerAddress` links (default 3) every link lifetime, the day's cap never holds back a member's link, and over a day that is more than a small mail plan's quota. The last admin is refused. A row of the app's own tables that references the user goes as its foreign key's `on delete` says; with no `on delete`, the removal fails with the database's error and nothing is removed.
- **More than the caps.** Nothing is keyed on a client address. An app that needs more puts its platform's firewall in front of the sign-in page and `/api/auth` (on Vercel, the project's Firewall rules).
- **Test suites.** The caps hold in every environment. A test suite that signs one address in by mailed link more often than `linksPerAddress` times in a window (a link's lifetime, 15 minutes by default) is mailed nothing past the cap, and its next sign-in waits for a link that never comes. Sign that address in without mail (`POST /api/auth/without-mail`, §2), or raise `linksPerAddress` for the tests.

### Storybook previews: a second Vercel project

Every app has a Storybook (`pnpm storybook` locally, on port 6006), and the shared CI builds every story (`pnpm storybook:build`), so a broken story fails the PR. Every pull request can also carry a live Storybook beside the app's preview: a **second Vercel project** on the same repository, which the Vercel bot adds as its own row in the PR comment it already posts.

Its config is `storybook-deploy/vercel.json`, not the root one; `stack sync` writes it from `@wwchen/stack-fe`. A project rooted at the repository root would inherit the root `vercel.json`: the framework preset, `stack vercel-build` (which migrates a database) and the crons. From its own folder it installs and builds at the repository root (`cd ..`), writes the static build to `storybook-deploy/storybook-static`, uses no framework preset and registers no cron. Its `ignoreCommand` builds whenever Vercel has no earlier deploy of the branch (no `VERCEL_GIT_PREVIOUS_SHA`) or holds a SHA the clone lacks. Otherwise it skips only when nothing Storybook reads changed since that deploy: `src/`, `.storybook/`, `public/`, `package.json`, `pnpm-lock.yaml`, the Next and PostCSS configs, `tsconfig.json` or the folder itself. Storybook reads no environment variable and no database: every story renders from fixture data, and the stack's preview logs a navigation instead of making it.

Set it up once, in the Vercel dashboard:

- [ ] **Add New → Project**, import the app's repository again, and give the project its own name.
- [ ] **Root Directory**: `storybook-deploy`. Leave **Include files outside the root directory in the Build Step** on: the build needs the whole repository.
- [ ] Leave the Framework, Build, Output and Install settings on their defaults: `storybook-deploy/vercel.json` overrides them.
- [ ] **Node.js Version**: the app's (`.nvmrc`, `engines`). This project has no `package.json` of its own, so Vercel uses the project setting.
- [ ] Add **no environment variables** and **not the Neon integration**. Nothing in Storybook needs them, and a credential there would only be a leak. `stack doctor` audits the app's project, not this one.
- [ ] **Deployment Protection**: keep Vercel Authentication on for previews unless you are content for anyone with the URL to see every story and its fixtures. Fixtures are fake data, like `seed`; never put real people's data in one.
- [ ] Leave the Vercel bot's **PR comments** on, so the Storybook link appears on every PR.
- [ ] Hobby's build minutes and concurrent builds are shared across both projects (and every other app on the account, §7): a PR now queues two builds, and the ignore step is what keeps a backend-only commit from paying twice.

**An app made before Storybook was in the template.** `copier update` adds `.storybook/preview.tsx` and its `stack sync` writes `.storybook/main.ts` and `storybook-deploy/vercel.json` (the example component and story are for a new app only), and never touches `package.json` or `tsconfig.json`. To turn Storybook on, add the scripts, devDependencies and `tsconfig.json` include that `packages/fe/README.md` lists under "What an app writes", then `pnpm install` and write the first story. The shared CI runs `pnpm storybook:build` in every app, so an app's CI fails until these files and packages are added.

`.storybook/main.ts` is `@wwchen/stack-fe`'s: `stack sync` rewrites it, so a fix to Storybook's config arrives in the stack's update PR. The app's own Storybook setup (its stylesheet, font and icons) is `.storybook/preview.tsx`, which stays the app's. The update PR moves only packages the app already lists, so when the config needs a new one the release notes name it, and the PR's Storybook build fails until it is added.

**An app whose Storybook predates Tailwind's Vite plugin.** Its stylesheet's imported `url()`s (LDS's fonts) 404 in Storybook: Vite inlines the imports before Tailwind's PostCSS plugin can rebase them. The update that brings the plugin rewrites `.storybook/main.ts` through `stack sync`; add the `@tailwindcss/vite` devDependency at the app's `tailwindcss` version. An app whose `main.ts` was still scaffold-once loses any edits to it there: move them to `preview.tsx`. The Next app is unaffected.

## 4. Moving an existing app onto the stack

An app that already runs in production keeps its Vercel project and its Neon project (when it has a database), and moves over in this order:

1. **List the packages, then `stack sync`.** The app's `package.json` is the only list of the stack packages it uses: `@wwchen/stack`, `@wwchen/stack-infra` and `@wwchen/stack-fe`, which every app lists, and `@wwchen/stack-db`, `@wwchen/stack-auth`, `@wwchen/stack-connections` and `@wwchen/stack-notify` for what the app has; `packages/fe/README.md` lists `@wwchen/stack-fe`'s peers (lew-ds, Tailwind, Storybook) and the starter files the app writes for it (its stylesheet, PostCSS config, icon list and Storybook preview). Install the packages, then run `pnpm exec stack sync`, which writes each package's blocks, the files it owns and `src/stack/{env,health,next,settings}.ts`, and `pnpm exec stack check`, which app CI runs. `stack sync` refuses a file the app already has at a path a package owns and says which: move your code out of it or delete it, then run it again. The app's `src/lib/env.ts` passes the generated `fragments` to `defineEnv`, and its `vitest.config.ts` passes them to `stackVitestConfig`, so each package's variables and test values arrive with the package (the template's `src/lib/env.ts` and `vitest.config.ts` are the reference).
2. **The app's own files the packages read.** The files a package owns import modules that are the app's own code, and some packages' commands read more; `stack sync` never writes them, `stack check` names each one that is missing, and each package's README shows them. `@wwchen/stack`'s health route and `next.config.ts` import `src/lib/env.ts`, which exports `env` (`defineEnv` over the generated `fragments`: the route reads `env.HEALTH_TOKEN` and hands `env` to each package's health check), and `next.config.app.ts`, whose default export is the app's own Next config. If the app has sign-in, `@wwchen/stack-auth`'s routes, sign-in actions and components import `src/lib/auth.ts`, which exports `auth` (its `createAuth` object), and `stack.config.ts` gives the package its settings, which the auth object takes as `config: authConfig` from the generated `src/stack/settings.ts`. If the app has a database, `@wwchen/stack-db`'s commands read `drizzle.config.ts`, `src/db/schema.ts`, `src/lib/db.ts` and `db/seed.ts`.
3. **Other origins, and a `Content-Security-Policy` of the app's own.** The stack sends the policy, and it refuses every origin but the app's own on a production build and on a preview, though not under `pnpm dev`: list each origin a page loads an image, a script, a frame or anything else from in `coreSettings({ allowedOrigins })` in `stack.config.ts`, then run `stack sync`. An app that sets the policy itself moves its origins there and deletes the header: with one in `next.config.app.ts` its build fails, and with one in `vercel.json` or in its own source under `src/`, `stack check` does. Nothing names a policy in a file of the app's own at a path a package owns, `next.config.ts` or, with sign-in, `src/proxy.ts`: `stack sync` only asks you to move your code out or delete the file, so take the origins with you. (`@wwchen/stack-upgrade` names one, and `cspConnectSrc`, only in a file the stack wrote.) The kinds, and what listing a `scripts` origin gives it, are in [`@wwchen/stack`'s README](../packages/stack/README.md#other-origins).
4. **If the app has a database, expect the old `.env` to point at production.** The stack's local tooling refuses it ("Refusing to use the production database"): that is the guard working. Never weaken it or set `ALLOW_REMOTE_DATABASE` to get past it; move local work onto a dev branch (§2) and take `DATABASE_URL` out of `.env`. A production command is a deliberate `ENV_FILE`.
5. **The framework preset.** A project created for a non-Next app has the preset "Other", and Vercel then does not serve the app as Next.js. Set `"framework": "nextjs"` in `vercel.json` (it overrides the preset) or change the preset in Project Settings.
6. **If the app has a database, `DATABASE_URL_UNPOOLED`** for Production: production's direct (non `-pooler`) URL, so the build migrates through the direct endpoint.
7. **Preview's own secrets, and if the app has a database, `seed` and `preview` before the first preview build.** Give Preview its own secrets (§3). With a database, run `stack neon seed`, then `stack neon reset-preview --set-vercel`, before pushing the branch that moves the app; a preview build with no Preview `DATABASE_URL` fails. Set `PRODUCTION_DATABASE_HOST` in all three environments (§3). If the Neon Vercel integration was connected, turn off its preview branches and remove the variables it created.
8. **Run `stack doctor`** and fix every error before merging.
9. **If the app has a database, keep the old tables** until the move is checked in production: migrations are expand-then-contract, so the stack's tables are added beside the old ones and the old ones are dropped in a later migration. Or skip moving data and have people set up again: connections are re-made by each person.
10. **If the app has sign-in, the first admin** is added with `user:first-admin` and `ENV_FILE`, as in "First admin (production)" above; `stack user:role` promotes anyone else.
11. **Never change `TOKEN_ENCRYPTION_KEY` if tokens move.** A new key cannot decrypt the stored tokens, and every connection breaks. Keep the old value in Production (Preview still gets its own).

## 5. Email: a verified Resend domain

In an app with mail, `stack launch` does this section: it adds the sender's domain to Resend when Resend does not list it, asks Resend to check one that is not verified, shows the DNS records it wants, makes two keys that can only send (`my-app production` and `my-app preview`), and sets `RESEND_API_KEY` and `EMAIL_FROM` on Vercel. The DNS records are yours to add. By hand:

1. In Resend, Domains, Add Domain. Add the records it shows where the domain's DNS is managed, then have Resend verify it.
2. In Resend, API Keys, Create API Key, twice: names `my-app production` and `my-app preview`, permission Sending access, limited to that domain. Each value is shown once.
3. Set `RESEND_API_KEY` (each environment its own key) and `EMAIL_FROM` for Production and Preview (§3), and deploy.

Resend's free plan allows few sending domains, so several apps can share one verified domain. Set `EMAIL_FROM` to an address on that domain (for example `My App <login@mail.example.com>`); Resend rejects a sender on an unverified domain. Add the app's name to the display name, not a new domain.

## 6. Scheduled jobs: `CRON_SECRET`

On Vercel's Hobby plan crons run at most daily. For anything more frequent, point an external uptime monitor (UptimeRobot, say) at the job route with the header `Authorization: Bearer <CRON_SECRET>`. Jobs answer only that bearer secret (set `CRON_SECRET` in Vercel; Vercel's own cron sends it too). The health route `/api/health` never wakes the database unless called with `HEALTH_TOKEN` as the bearer.

**An app that sets Next's `trailingSlash`** needs the slash in each cron's `path` in `vercel.json`, and in the URL a monitor calls: `/api/cron/daily/`, not `/api/cron/daily`, which is the path a new app starts with. Next answers the path without it with a redirect, Vercel's cron does not follow one, and the job never runs.

## 7. Shared free-plan budgets

Apps on one Vercel Hobby account draw on the same allowances (daily cron schedules only, 60s function limit), and Neon's free plan limits compute hours per project. Track each app's crons, function time and mail outside this repository, and if a new app pushes the account past a limit, move a schedule to an external monitor or retire a cron first.

## 8. Releases

One version covers the packages (`@wwchen/stack`, `@wwchen/stack-fe`, `@wwchen/stack-db`, `@wwchen/stack-auth`, `@wwchen/stack-connections`, `@wwchen/stack-notify`, `@wwchen/stack-infra`, `@wwchen/stack-upgrade`), the template and the shared workflow: release-please opens a release PR on `main`, merging it tags `vX.Y.Z`, and `release.yml` builds and tests every package, then publishes `@wwchen/stack-notify`, `@wwchen/stack`, `@wwchen/stack-fe`, `@wwchen/stack-db`, `@wwchen/stack-auth`, `@wwchen/stack-connections`, `@wwchen/stack-infra` and `@wwchen/stack-upgrade`, in that order (dependencies first: fe, db and infra peer on the stack, auth depends on notify and peers on the stack and db, connections peers on the stack and db, and the upgrade depends on no package of the suite), through npm trusted publishing (OIDC, no stored token). Each is packed with `pnpm pack`, which turns `workspace:*` into the exact version, and the tarball goes out with `npm publish <tarball> --provenance --access public`. `copier.yml`'s `stack_version` default is bumped in the same PR, so the template, `@v{{stack_version}}` workflow pin and `copier update`'s `v${version}` ref all agree. Apps pick a release up through their `copier-update` workflow, one PR per release (`docs/upgrading.md`).

- **PR titles are conventional commits** (`fix(auth): …`, `feat(template): …`), checked by `pr-title.yml`: a squash merge commits the title to `main`, and release-please reads only conventional commits.
- **Release runs go one at a time**, and `publish` checks out the release's tag and refuses it when any package's version is not the tag's.
- **A version npm already has is skipped**, so when a publish stops part-way (say the stack is out but auth is not), running the workflow by hand with the same tag publishes only what is missing.
- **To publish a tagged release that never reached npm**, run the `release` workflow by hand (Actions → release → Run workflow) with its tag, `vX.Y.Z`.

### First publish (manual, by the owner)

Trusted publishing can only be configured on a package that already exists, so the first version is published by hand.

0. In the repository's Settings, Actions, General, Workflow permissions, tick **Allow GitHub Actions to create and approve pull requests**. Without it (or `RELEASE_PLEASE_TOKEN`, below) release-please fails with "GitHub Actions is not permitted to create or approve pull requests".
1. Merge the first release-please PR. `release-please-config.json` carries `"release-as": "0.1.0"` so the first release is 0.1.0. The tag `v0.1.0` is created and the `publish` job runs; it will fail at `npm publish` because no trusted publisher exists yet. That is expected.
2. Locally, on the tagged commit:
   ```sh
   git checkout v0.1.0
   pnpm install --frozen-lockfile && pnpm --filter @wwchen/stack build
   npm login
   out="$(mktemp -d)"
   tarball="$(cd packages/stack && pnpm pack --pack-destination "$out" --json | node -p "JSON.parse(require('node:fs').readFileSync(0, 'utf8')).filename")"
   npm publish "$tarball" --access public
   ```
   Publish the tarball `pnpm pack` makes, as the release workflow does: it turns `workspace:*` into the exact version, which a plain `npm publish` in the package folder would publish literally. (Provenance needs CI, so the first publish has none.)
3. On npmjs.com, open the package, Settings, Trusted publisher, and add the GitHub Actions publisher: owner `wwchen`, repository `bootstrap-stack`, workflow `release.yml`.
4. Remove `"release-as": "0.1.0"` from `release-please-config.json` in a PR, so later versions follow the commits. From the next release on, CI publishes.

### A new package in the release (one-time, by the owner)

npm configures a trusted publisher only on a package that exists, so a name the release has never published needs a hand-published placeholder first. Without it the first CI publish of that name fails, and the packages after it in the order are not published either. Each name in the release needs one, once, before the first release that carries it is tagged; a name npm already has needs nothing.

Do it right before merging that release's release-please PR: the trusted publisher must be used by a publish within two days of being added, or it has to be added again.

1. Publish a `0.0.0` placeholder of each name in the release that npm does not have yet, by hand, from an empty folder outside the repository. The loop names every package of the release (add any the release gains), skips each one npm already has, and stops at any npm error other than "not found":
   ```sh
   npm login
   for name in stack stack-fe stack-db stack-auth stack-connections stack-notify stack-infra stack-upgrade; do
     err=$(npm view "@wwchen/$name" version 2>&1 >/dev/null) && continue
     case "$err" in *E404*) ;; *) printf '%s: %s\n' "$name" "$err"; break ;; esac
     mkdir "$name" && printf '{ "name": "@wwchen/%s", "version": "0.0.0" }\n' "$name" > "$name/package.json"
     (cd "$name" && npm publish --access public)
   done
   ```
   Only the placeholder goes out by hand: every real version is published by CI, with provenance.
2. On npmjs.com, open each package the loop published, Settings, Trusted publisher, and add the same GitHub Actions publisher as the stack's: owner `wwchen`, repository `bootstrap-stack`, workflow `release.yml`.
3. Merge the release PR. If its `publish` failed at a new package anyway (a step was missed, or the publisher expired), finish the steps (the placeholder is already there; add the publisher again if it expired), then run the `release` workflow by hand with the tag: it skips what npm already has.

### Versions before 1.0

The stack stays on 0.x until apps have run on it in production long enough to call it proven. `bump-minor-pre-major` keeps it there: a `feat` bumps the minor version, and so does a breaking change (`feat!`), so read every 0.x minor release's notes before merging its upgrade PR. Going to 1.0.0 is a deliberate step: set `"release-as": "1.0.0"` again for that one release.

### A GitHub App or token, so bot PRs trigger CI

PRs opened with the default `GITHUB_TOKEN` do not trigger other workflows, so a bot PR would sit with no checks and a required `ci-passed` would block it. Create a GitHub App (or a fine-grained token) with contents and pull-requests write on the repositories involved and store it as:

- `RELEASE_PLEASE_TOKEN` in this repository: used by `release.yml`, so the release PR runs CI;
- `STACK_BOT_TOKEN` in every app, **required**: used by `copier-update.yml` to push and open the upgrade PR, so it runs CI. It also needs **workflows** write: every upgrade changes `.github/workflows/ci.yml`, which `GITHUB_TOKEN` may not push. Without the secret the workflow stops at its first step and says so;
- Renovate: install the Renovate GitHub App (its PRs are opened as the app and do trigger CI). It manages an app's other dependencies; the stack, its peers and the stack-owned workflows move only in the `copier-update` PR (`docs/upgrading.md`).

`release.yml` falls back to `GITHUB_TOKEN` when `RELEASE_PLEASE_TOKEN` is missing; then re-run CI on the release PR by hand (close and reopen it, or push an empty commit). `copier-update.yml` has no fallback.

### Release notes: magic links across the better-auth upgrade

The better-auth bump to 1.7.29 (a critical OAuth-state advisory) and the stack's switch to storing magic-link tokens hashed change how a link is looked up. **Magic links issued before the upgrade is deployed are refused after it**; people who requested one just before the deploy must ask for a new link. The window is at most 15 minutes (the link lifetime). Mention this in the release notes of the first release that carries the bump, and prefer deploying outside busy hours.
