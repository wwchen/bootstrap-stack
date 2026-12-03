# @wwchen/stack-auth

Sessions and invite-only sign-in for Next.js apps: `createAuth` over a provider, the Better Auth provider that runs in the app over its own database, and the `proxy.ts` helpers. Sign-in never creates users: every user is added first, has an email, and the email is unique, trimmed and lower-cased.

Peers: `next` and `drizzle-orm`, at the exact versions in this package's `package.json`. Mail goes out through [`@wwchen/stack-notify`](../notify).

| Import | What it gives you |
| --- | --- |
| `@wwchen/stack-auth` | `createAuth`: sessions, sign-in and sign-out, password sign-in and changes (`signInWithPassword`, `password.has`, `password.set`), the hourly sign-in limits (`RateLimitStore`, `memoryRateLimitStore`, `rateLimitedResponse`), `PasswordSetResult`, `PASSWORD_ROUTES` (Better Auth's password routes, none served over HTTP), `waitForMagicLink` for tests and e2e, `safeNext`, `rateLimit`, `clientIp` |
| `@wwchen/stack-auth/better-auth` | `betterAuthProvider` (magic link, optional Google for existing users, opt-in `emailAndPassword` reached through `createAuth`'s `signInWithPassword` and `password`), `authTables`, `databaseRateLimitStore` (the `rate_limit` table's `RateLimitStore`; `RateLimitTable` types the table), the user-management errors |
| `@wwchen/stack-auth/proxy` | `sessionProxy` and `proxyMatcher` for the app's `src/proxy.ts` |

`@wwchen/stack/auth`, `/auth/better-auth` and `/auth/proxy` re-export this package.
