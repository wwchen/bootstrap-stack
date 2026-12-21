# Sign-up: anyone may create an account, where the app says so

Date: 2026-12-21 · Status: proposed

Project 1 of `2026-12-21-three-kinds-of-app-roadmap.md`: what a members' site needs that sign-in does not give. It lives in `@wwchen/stack-auth` and the template.

## Intent

A members' site is one anyone can join: a visitor creates an account, signs in and sees their own content. Sign-in is invite-only by construction: `stack user:create` is the only way a user row comes to exist, and four places in the Better Auth provider refuse to make one (the magic-link plugin, the mail step, Google's settings, and a last check on every account Google would create). An app that wants strangers to join has no way to say so.

Opening sign-up also changes who can make the app send mail. Invite-only, a stranger's request mails nobody: an address without a user is sent nothing. Open, every request mails the address it names, so anyone can aim the app's mail at any inbox and spend its daily quota. Sign-in counts no requests, because invite-only makes counting pointless. Open sign-up brings a count, for the apps that open it and no others.

## Goals

- An app opens sign-up with one option where it configures sign-in, `src/lib/auth.ts`. A new app answers one template question.
- One form serves both: a person types their email and gets a link; opening it signs them in, and creates their account when they have none. With Google on, "Continue with Google" does the same.
- An account exists only for an address someone proved they hold: they opened a link mailed to it, or Google reports it verified.
- A new account is a `user`. An admin is made by `stack user:create --admin` or `stack user:role`, as in every app.
- Mail sent on a stranger's request is counted and capped, per address and across new addresses. Strangers' requests never hold back a member's sign-in link.
- Every address gets the same answer, whatever its state and whichever cap held a mail back.
- An invite-only app is untouched: the same behaviour, no new table, no migration, and no edit on upgrade.
- The owner can remove an account from the command line.

## Non-goals

- A separate sign-up page, or a form that asks for more than an email (a name, a password, terms to accept).
- An account page: changing a name or an email, or a person deleting their own account.
- Approval before joining, invitation codes, or sign-up limited to some email domains.
- CAPTCHAs, bot scoring, or limits per client address.
- Sign-up with a password. A password belongs to an existing user.
- A public landing page. An app's public pages are its own, opened with `publicPaths`; the sign-in page is the front door of an app that has none.
- Limiting requests themselves. A request that sends no mail still costs a function call and a short-lived `verification` row, in either mode.
- A second sign-in provider (Approaches, 4).

## Anti-goals

- **A user row for an address nobody proved.** No path creates one: not a request for a link, not Google with an unverified address, not signing in without mail.
- An answer, page or mail that tells a caller whether an address has an account, or which cap held a mail back.
- The addresses of people who never joined, kept in the database. A counter's key is a keyed hash of the address.
- A mail sent uncounted. When the count cannot be written, the mail is not sent.
- A cap keyed on a client address. Forwarded headers are not trusted for this, and no option asks how many proxies to trust.
- The page and the provider disagreeing about whether sign-up is open. The page asks the auth object.

## Approaches

1. **Emailed link and Google, with a cap on mail** (chosen). Anyone with an email address can join; the app's own mail carries the link; a small table counts it.
2. **New accounts through Google only** (dropped). No mail to strangers, so nothing to count and no table. It turns away everyone without a Google account and makes a Google OAuth client a required step of going live.
3. **Emailed link and Google, uncounted** (dropped). The least to build. One script can fill an inbox from the app's domain, or spend the mail plan's daily quota so that no member gets a link.
4. **An identity-aware proxy in front of the app: Cloudflare Access** (not this project; the roadmap's project 6). Cloudflare signs people in, and the app verifies the signed header it adds and looks the email up in its user table. Sign-up becomes a policy at Cloudflare, and the app sends no sign-in mail and keeps no sessions. Against it for a site anyone can join: its free plan includes 50 users; the app's domain has to be a zone on Cloudflare, so preview deployments and local runs need another way in; and it is a second provider behind `createAuth`, whose interface is shaped by links, Better Auth's sessions and the acting state kept on the session row. It suits a private app with a few people better than a members' site. Sign-up below is a provider's option, so a second provider takes the same one.

The owner chose 1.

## The option

`betterAuthProvider` takes `signUp`. Absent or `{ open: false }`, sign-in is invite-only, as it is in every app made before this.

```ts
export const auth = createAuth({
  provider: betterAuthProvider({
    db,
    tables: { appUser, session, account, verification, assumeEvent, signUpLimit },
    baseURL: env.APP_URL,
    secret: env.BETTER_AUTH_SECRET,
    mailer,
    // Anyone may create an account, by emailed link or with Google.
    signUp: { open: true },
  }),
  assume,
});
```

```ts
export type SignUp =
  | { open: false }
  | { open: true; linksPerAddressPerHour?: number; newAddressesPerDay?: number };
```

- `linksPerAddressPerHour`, default 3: how many links one address is mailed in an hour, whether or not it has an account.
- `newAddressesPerDay`, default 50: how many links a day go to addresses with no account. An app sets it below its mail plan's daily quota, so members' links always have room.
- Both are positive integers. Anything else throws when the provider is built, and the error names the option.
- With `open: true`, the options' type requires `tables.signUpLimit`: an app cannot open sign-up without the table that counts its mail.

It is an option in `src/lib/auth.ts`, beside `google`, `emailAndPassword` and `magicLinkTtlSeconds`, and not a setting in `stack.config.ts`, for three reasons. Opening sign-up needs the table passed in the same call, where TypeScript holds the two together. No `stack` command reads it. And nothing is generated, so an existing app's upgrade has no step.

## Behaviour

### Asking for a link

| The address | Invite-only | Open |
|---|---|---|
| Has an account | mailed a link | mailed a link, within the address's cap |
| Has none | sent nothing | mailed a link, within both caps |
| What the page answers | the same for both | the same for both |

The count lives in the provider's mail step (`sendMagicLink`), the one place every request for a link passes: the sign-in page's action calls it in-process, and Better Auth serves `POST /api/auth/sign-in/magic-link` over HTTP. With sign-up open, the step does this in order:

1. Looks the address up. Inside signing in without mail, an address with no account gets nothing, as in an invite-only app, and the steps below do not run.
2. For an address with no account, adds one to the day's count of new addresses. Over `newAddressesPerDay`, it stops: nothing is sent.
3. Adds one to the address's count for the hour. Over `linksPerAddressPerHour`, it stops.
4. Mails the link.

A count that cannot be written is an error: no mail goes out, and the request answers `unavailable`, as any failure of the mail step does. The mail is the same for every address, and gains one line: that a person who did not ask for it can ignore it.

With sign-up closed the step is what it is in every app: no account, no mail, and no count is read or written.

### Opening the link

The magic-link plugin's `disableSignUp` follows the option. With sign-up open, opening a link for an address with no account creates the user, with the email marked verified and the role `user`, and signs them in. Nothing is created when the link is asked for, so an address nobody proves never becomes a row.

A new user needs a name, which the column requires. A user created with none gets the part of their address before the `@`, as `stack user:create` gives; a name a caller passes to Better Auth's route is kept, cut to 100 characters.

### Google

With sign-up open and Google configured, Google's `disableSignUp` and `disableImplicitSignUp` are off, and a first "Continue with Google" for an address with no account creates the user, as a `user`, with Google's name.

The last check (`user.validateUserInfo`) stays, with a new rule: an account Google would create is refused unless sign-up is open and Google reports the address verified. An unverified address is refused with its own code, so the page can say why. Linking is unchanged: a member's first Google sign-in attaches to their account only when Google reports the address verified.

Google sends no mail, so nothing is counted.

### The caps

Each count is one row for one window: an address's count for a clock hour, the new addresses' count for a UTC day. A window is fixed, so around the turn of an hour an address can be mailed up to twice its cap within minutes. Adding to a count is one statement that inserts the row or increments it and returns the new value, so two requests at once cannot both slip under a cap.

The key of an address's row is `address:` and the HMAC-SHA-256, in hex, of the normalised address under the provider's `secret`. The new addresses' row has the key `new`. The first request of a day deletes the rows of windows more than two days old.

What the caps leave open, by choice: someone can use up the day's new-address mail with made-up addresses, and no new person can then join by email until the next day. Members still get their links, the cap being on new addresses only, and Google still creates accounts. An app that needs more puts its platform's firewall in front.

### When new accounts are paused

The auth object says whether sign-up is open and whether it is paused:

```ts
auth.signUp.open; // boolean
await auth.signUp.paused(); // true once today's count of new addresses has reached the cap
```

`AuthProvider` gains an optional `signUp: { paused(): Promise<boolean> }`, present when the provider's sign-up is open; `createAuth` turns it into `auth.signUp`, with `open: false` and `paused()` false for a provider without it.

The sign-in page shows a notice above the form while sign-up is paused, to everyone, before they type anything: it depends on no address, so it tells a caller nothing about one.

### The sign-in page

The page is the template's, and reads `auth.signUp`: no template condition decides its wording, so an app that opens sign-up later gets the open page without rendering the template again. With sign-up closed, every sentence is what it is in every app.

With sign-up open:

```
Sign in to My App
New here? Enter your email and we'll set up your account.

  [ New accounts by email are paused until tomorrow.        ]   only while paused
  [ If you already have an account, sign in as usual.       ]

  Email  [______________________________]
  [ Email me a link ]
  [ Continue with Google ]                                      with Google on
```

- After a request: "Check your email for a link. If none arrives in a few minutes, try again later."
- Google refused because the address is not verified, creating or linking: "Google has not verified this email address. Use an emailed link instead."
- Every other sentence, and the rule that nothing from the URL is rendered, stay.

### Signing in without mail, and passwords

Signing in without mail reaches existing users only, in both modes. Passwords never sign anyone up, in both modes.

### `stack user:remove`

`stack user:remove <email> [--preview]` removes a user through the app's auth object, as `user:create` and `user:role` reach it: the user, their sessions and their linked accounts go, the last admin is refused, and an email no user has is an error. What happens to rows of the app's own tables that reference the user is their foreign key's `on delete`; one with none makes the removal fail with the database's error, and nothing is removed.

## The table

`authTables()` also returns `signUpLimit`:

| Column | Type | |
|---|---|---|
| `key` | text | `address:<hmac>` or `new` |
| `window_start` | timestamp with time zone | the start of the hour or the UTC day |
| `count` | integer | requests in the window |

The primary key is `(key, window_start)`, and the table's name is `sign_up_limit`. The type of the tables the provider takes (`AuthTables`) holds it as optional. An app's schema names the tables it takes from `authTables()`, and drizzle-kit generates only what the schema exports, so an invite-only app, which does not name it, has no such table.

## The template

- A question, `sign_up`, asked with `sign_in` and defaulting to no: "Let anyone create an account (no: an admin adds each user)". `--data` that says yes without `sign_in` is refused.
- With yes, `src/db/schema.ts` names `signUpLimit` among sign-in's tables, and `src/lib/auth.ts` passes it and `signUp: { open: true }`. Copier's `stack db:upgrade` task generates the table's migration into the new app's `drizzle/`, as it does a connected-accounts table.
- With yes, the app's own sign-in test (`tests/integration/routes.test.ts`) expects an unknown address to be mailed one link and no user to exist until it is opened.
- The help text of `sign_in` and `google_sign_in`, and the comment on `google` in `src/lib/auth.ts`, say "users an admin adds" only where sign-up is closed.
- `examples/basic` answers yes, so this repository's CI typechecks, builds and tests an app with sign-up open. The invite-only render is covered by the Copier tests and by every package's own tests.

## An existing app

Upgrading changes nothing and asks for nothing: `signUp` is optional, and so is the table.

To open sign-up later:

1. `src/db/schema.ts`: add `signUpLimit` to the tables taken from `authTables()`.
2. `src/lib/auth.ts`: pass `signUpLimit` in `tables`, and `signUp: { open: true }`.
3. `pnpm db:generate add_sign_up_limit`, and commit the migration. It adds one table, and the build applies it before the new code serves.

An app that replaced the template's sign-in page reads `auth.signUp` in its own.

## Documentation

- The sign-in rules `stack sync` writes into `AGENTS.md` and `CLAUDE.md`: rule 1 says sign-in creates a user only where `src/lib/auth.ts` opens sign-up, and only for a proven address; the command table gains `stack user:remove`.
- `README.md`, `packages/auth/README.md` and the provider's module comment say "invite-only unless the app opens sign-up" where they say invite-only.
- `docs/runbook.md`: a section on open sign-up (the option, the two caps against the mail plan's quota, what a pause looks like, removing an account), and the first admin of an app with sign-up open, who can also sign up and be given the role with `stack user:role`.
- `docs/upgrading.md`: the release's section says there is nothing to do, and gives the three steps above.

## Constraints

- Better Auth 1.7.29, as the provider uses it: the magic-link plugin's `disableSignUp` and `sendMagicLink`, Google's `disableSignUp` and `disableImplicitSignUp`, and `user.validateUserInfo`, which receives the user about to be created and where it comes from.
- Better Auth's own `rateLimit` stays off. It keys on the client's address and does not see in-process calls, which is how the sign-in page asks for a link.
- One option decides every place that makes or refuses a user. None of them reads anything else.
- The change is additive: no existing column, table, option or answer code changes meaning.
- The repository's rules in `CLAUDE.md`, and the suite's one version.

## Testing

Each of these is shown by a test against PGlite, in the provider's own suite unless it names another:

- Closed: the provider's existing tests pass unchanged, and no statement touches `sign_up_limit`.
- Open: a request for an address with no account mails one link and creates no user; opening it creates a `user` with the email verified and a name, and signs them in; a second request signs the same user in.
- Open: the fourth request for one address in an hour mails nothing and answers as the first did; the request after `newAddressesPerDay` new addresses mails nothing, a member is still mailed, and `paused()` is true.
- Open: the table holds no address in the clear; a count that fails to write sends no mail.
- Open: a request through `POST /api/auth/sign-in/magic-link` is counted as the page's action is.
- Open: Google creates a user for a verified address, refuses an unverified one, and links as it does closed. Signing in without mail creates nobody.
- The types: `signUp: { open: true }` without `tables.signUpLimit` does not compile.
- `stack user:remove`: removes, refuses the last admin, and fails for an unknown email.
- The template: a render with `sign_up` yes holds the three edits and its own test; `examples/basic` passes the gate.

## Left to the builder

- Where the counting lives in the package, and the statement that adds to a count.
- The codes and wording of errors and command output, beyond the page's sentences above.
- How the pause notice looks, with the components `@wwchen/stack-fe` has.
- Where each documentation change sits in its file.
