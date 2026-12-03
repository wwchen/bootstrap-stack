# @wwchen/stack-auth

Sessions and invite-only sign-in for Next.js apps: `createAuth` over a provider, the Better Auth provider that runs in the app over its own database, and the `proxy.ts` helpers. Sign-in never creates users: every user is added first, has an email, and the email is unique, trimmed and lower-cased.

Peers: `next` and `drizzle-orm`, at the exact versions in this package's `package.json`. Mail goes out through [`@wwchen/stack-notify`](../notify).

| Import | What it gives you |
| --- | --- |
| `@wwchen/stack-auth` | `createAuth`: sessions, sign-in and sign-out, the hourly sign-in limit, `safeNext`, `rateLimit`, `clientIp` |
| `@wwchen/stack-auth/better-auth` | `betterAuthProvider` (magic link, optional Google for existing users, opt-in `emailAndPassword` reached in-process through `provider.instance`), `authTables`, the user-management errors |
| `@wwchen/stack-auth/proxy` | `sessionProxy` and `proxyMatcher` for the app's `src/proxy.ts` |

`@wwchen/stack/auth`, `/auth/better-auth` and `/auth/proxy` re-export this package.
