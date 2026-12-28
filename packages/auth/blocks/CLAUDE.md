<!-- Owned by @wwchen/stack-auth: `stack sync` rewrites everything between these markers. Put your own text outside them. -->

## Sign-in

Better Auth, self-hosted, through `@wwchen/stack-auth`: email magic link, optional Google.

| Task | Command |
|---|---|
| Add a user / an admin | `stack user:create <email> [--admin]` (on your dev branch; production: the runbook's "First admin") |
| Make the first admin | `stack user:first-admin <email>` (changes nothing once there is an admin; `--check` says whether there is one) |
| Sign in on a preview | `stack user:create <your email> --admin --preview` (your own email only; `stack neon reset-preview` drops it) |
| Change a user's role | `stack user:role <email> <admin\|user>` (keeps at least one admin) |
| Remove a user | `stack user:remove <email>` (their sessions and linked accounts go too; the last admin is refused) |
| Sign in without mail (lower environments) | `POST /api/auth/without-mail` with `{ "email": "…", "next": "/" }`, on a preview with header `x-preview-sign-in-secret: $PREVIEW_SIGN_IN_SECRET`; or the sign-in page's form |

1. Everyone signs in by email. Sign-in creates a user only where `src/lib/auth.ts` opens sign-up (`signUp: { open: true }`), and only for an address its holder proved: by opening an emailed link, or by Google reporting it verified.
2. Every user has an email: required, unique, lower-cased and trimmed.
3. Sign-in links are single-use and expire; OAuth `state` is signed and bound to the browser that started the flow.
4. Sessions: HttpOnly, Secure (when https), SameSite=Lax.
5. Anti-enumeration on magic links; hashed tokens.
6. Better Auth never stores third-party API tokens.
7. Acting: admins view the app as a user and impersonate someone, per environment, as `assume` in `stack.config.ts`'s `authSettings` says. `session.user` is who the app shows and judges; `session.acting` says who is really behind it and how (`view_as_user`, `see`, `act`). Start and stop only through sign-in's banner and picker. `stack sync` writes `assume` to `src/stack/settings.ts`, beside the sign-in page's address (`signInPath`), which code reads as `auth.signInPath` and never writes out.
8. While `session.acting.mode` is `see`, nothing may write: `getSession`/`requireSession` throw `ReadOnlySessionError` in any server action (a request with Next's `next-action` header, or a form post, which Next runs as an action before the page's JavaScript loads) and any request with a body (a non-empty `content-type`, a `content-length` other than 0, or a `transfer-encoding`, such as a JSON post), and, given the `Request`, in any method but GET and HEAD, so a see-only server action that reads the session throws, reads included, and `gate()` answers 403 to anything but GET and HEAD. A route handler reads the session with `auth.getSession(request)`, never `request.headers`, which carry no method. A route handler that writes on a GET is not covered: check `session.acting` there.
9. Signing in without mail is never available in production, whatever the settings; `PREVIEW_SIGN_IN_SECRET` targets Preview only.
10. A session says who someone is, not that they were invited: where sign-up is open, anyone holds one. A page, route handler or server action that reaches more than the signed-in person's own rows asks for the role (`auth.requireAdmin()`, `auth.gate({ admin: true })`) or names the owner in its query.
