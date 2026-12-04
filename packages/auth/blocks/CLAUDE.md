<!-- Owned by @wwchen/stack-auth: `stack sync-blocks` rewrites everything between these markers. Put your own text outside them. -->

## Sign-in

Better Auth, self-hosted, through `@wwchen/stack-auth`: email magic link, optional Google for added users.

| Task | Command |
|---|---|
| Add a user / an admin | `stack user:create <email> [--admin]` (on your dev branch; production: the runbook's "First admin") |
| Sign in on a preview | `stack user:create <your email> --admin --preview` (your own email only; `stack neon reset-preview` drops it) |
| Change a user's role | `stack user:role <email> <admin\|user>` (keeps at least one admin) |

1. Everyone signs in by email; sign-in never creates a user.
2. Every user has an email: required, unique, lower-cased and trimmed.
3. Sign-in links are single-use and expire; OAuth `state` is signed and bound to the browser that started the flow.
4. Sessions: HttpOnly, Secure (when https), SameSite=Lax.
5. Anti-enumeration on magic links; hashed tokens.
6. Better Auth never stores third-party API tokens.
