# @wwchen/stack-connections

Connected accounts for an app on [`@wwchen/stack`](../stack) (not sign-in): a signed-in person connects an account at another service so the app can work on their behalf, and the app stores that account's token encrypted.

Peers: [`@wwchen/stack`](../stack) and [`@wwchen/stack-db`](../db), at this package's version, and `drizzle-orm` at an exact pin.

## Entry points

| Import | What it gives you |
|---|---|
| `@wwchen/stack-connections` | `connectionTable`, `createConnections` (start and callback route handlers, `token`, `list`, `connected`, `disconnect`), the `ConnectionProvider` type each app implements for its own services, AES-256-GCM token encryption under `TOKEN_ENCRYPTION_KEY` |
| `@wwchen/stack-connections/env` | `connectionsEnv`: `TOKEN_ENCRYPTION_KEY` |

## Connected accounts

An app that works on someone's behalf at another service (reading their data there through its OAuth API) has the person connect that account after signing in. A connection never signs anyone in and never creates a user. Wiring, with `TOKEN_ENCRYPTION_KEY` set (`openssl rand -base64 32`, and kept forever: a new key makes every stored token unreadable):

```ts
// src/db/schema.ts
import { connectionTable } from "@wwchen/stack-connections";
export const connection = connectionTable(appUser);

// src/lib/connections.ts
import { createConnections } from "@wwchen/stack-connections";
export const connections = createConnections({
  db, table: connection, providers: [myService({ clientId, clientSecret })], // the app's own ConnectionProvider
  secret: env.BETTER_AUTH_SECRET, encryptionKey: env.TOKEN_ENCRYPTION_KEY, baseURL: env.APP_URL,
});

// app/api/connections/[provider]/start/route.ts — signed-in only
//   return connections.start(session.user.id, provider, url.searchParams.get("next") ?? "/");
// app/api/connections/[provider]/callback/route.ts
//   return connections.callback(request, session?.user.id ?? null);
```

The callback lands on `next` with `?connection=<provider>&result=<code>`, where the code is one of `connected`, `invalid`, `expired`, `wrong_user`, `denied`, `exchange`, `taken` or `acting` (the app refused: an admin acting as someone else would connect their own account under that person). It accepts a code only when the signed state holds, has not expired (10 minutes), this browser started the flow (a one-off HttpOnly cookie) and the same person is still signed in. Register `<APP_URL>/api/connections/<provider>/callback` as the provider's redirect URL. One account at a provider can be connected to one person here; removing a person removes their connections.

## In the `stack` command

The package's `./stack` entry gives `stack sync` its `CLAUDE.md`, `AGENTS.md` and `.env.example` blocks, its rules for writing a provider (`.claude/rules/stack-connections.md`, an owned file) and its env fragment. It gives `stack doctor` two warnings: one when `TOKEN_ENCRYPTION_KEY` is one variable for Production and Preview, and one when no `TOKEN_ENCRYPTION_KEY` targets Production, where the first connect would fail. The `stack` command orders it after `@wwchen/stack-db` and refuses an app that lists it without the database package.

## In `stack launch`

Connected accounts bring to [`stack launch`](../infra/README.md#stack-launch) one variable: `TOKEN_ENCRYPTION_KEY`, made for Production and for Preview, each its own.

## Adding it to an app

1. List `@wwchen/stack-connections` in the app's `package.json` at the stack's version, install, then `pnpm exec stack sync` (it writes the generated fragments, the blocks and the rules file).
2. Add the table to `src/db/schema.ts`, beside the app's user table: `export const connection = connectionTable(appUser);`
3. Generate its migration: `pnpm exec stack db:upgrade` (or `pnpm db:generate add_connections`).
