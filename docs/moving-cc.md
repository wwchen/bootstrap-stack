# Moving cc-rewards-tracker onto the stack

cc predates the stack and runs in production with real users, so it moves over by hand, not by
`copier copy`. This is the checklist for the parts that touch its data and its sign-in. Do it on a
branch, against a dev branch cut from `seed`, and deploy outside busy hours.

## 1. Bring `user` up to the stack's constraints (expand, then contract)

cc keeps Better Auth's user table as `user` (`authTables({ userTable: "user" })`). The stack's
definition is stricter than cc's table today:

| Column | cc now | The stack |
|---|---|---|
| `role` | `text`, nullable, no default | `text NOT NULL DEFAULT 'user'` |
| `email` | `NOT NULL UNIQUE` | also `CHECK (email = lower(btrim(email)))` (`user_email_normalised`) |

Switching the schema to `authTables` makes `drizzle-kit generate` emit the `NOT NULL` and the
`CHECK`, which fail on any row that does not already meet them. So backfill first, in a hand-written
migration (`drizzle-kit generate --custom`) that runs before the generated one:

```sql
-- Refuse, rather than merge, two users whose emails differ only in case or spaces.
DO $$ BEGIN
  IF EXISTS (SELECT lower(btrim(email)) FROM "user" GROUP BY 1 HAVING count(*) > 1) THEN
    RAISE EXCEPTION 'users share an email once lower-cased and trimmed; resolve them by hand';
  END IF;
END $$;
--> statement-breakpoint
UPDATE "user" SET "email" = lower(btrim("email")) WHERE "email" <> lower(btrim("email"));
--> statement-breakpoint
UPDATE "user" SET "role" = 'user' WHERE "role" IS NULL OR "role" NOT IN ('admin', 'user');
```

Then generate the migration for the new schema and check it contains only the `DEFAULT`,
`SET NOT NULL` and `ADD CONSTRAINT ... CHECK` for `user` (plus anything else `authTables` differs
on; read the diff, don't assume). Run both on a dev branch before production.

## 2. Neon Auth's `neon_auth` schema

cc's identity lived in Neon Auth until migration 0019 moved it back to `public."user"`. 0019 left
`neon_auth` in place ("Neon owns it"), so production still holds Neon Auth's copy of every user
(names, emails, roles).

- **Seed and below:** `stack neon seed` drops every non-system schema on the new seed, `neon_auth`
  included, then migrates from nothing. cc's 0013 recreates an empty `neon_auth` where it is
  missing, so the migrations still run. Branches cut from production, or from a seed made before
  the stack, may still carry the old copy: delete and re-cut every dev and preview branch after the
  first `stack neon seed` (`stack dev-setup`, `stack neon reset-preview`).
- **Check who owns `neon_auth` before the first `stack neon seed`.** The seed drops it on
  `seed-next` with `DROP SCHEMA`, which only the schema's owner (or a superuser) may run. Neon Auth
  creates the schema, so the role in your connection string may not own it:

  ```sql
  SELECT nspowner::regrole AS owner, current_user FROM pg_namespace WHERE nspname = 'neon_auth';
  ```

  If `owner` is not `current_user`, every `stack neon seed` fails on that drop (closed: `seed-next`
  is deleted and `seed` is untouched) until production no longer has the schema. So do the
  production step below first: after cc runs on the stack in production (§1 and §3 deployed, so
  nothing reads `neon_auth` any more), turn off Neon Auth and drop the schema, then seed.
- **Production:** once nothing reads `neon_auth` (grep cc for it first), turn Neon Auth off for the
  project in the Neon console and drop the schema, so production holds one copy of its users.

## 3. Passwords (ruling R29)

cc keeps password sign-in. The stack has no passwords by default; cc opts in:

```ts
export const authProvider = betterAuthProvider({
  // ...the usual options
  emailAndPassword: { minPasswordLength: PASSWORD_MIN_LENGTH, maxPasswordLength: PASSWORD_MAX_LENGTH },
});
export const auth = createAuth({ provider: authProvider /* ... */ });
```

- Sign-up stays off (`disableSignUp` is forced): a password belongs to a user who was added.
- `/api/auth/sign-in/email`, `/api/auth/change-password` and `/api/auth/verify-password` stay
  unserved (404). cc's server action calls
  `authProvider.instance.api.signInEmail` in-process, behind its own budget (`rateLimit` from
  `@wwchen/stack/auth` with a path of its own), as `src/lib/auth-password.ts` does today.
  `setPassword` and `changePassword` go through `authProvider.instance.api` the same way.
- Existing hashes in `account.password` (`provider_id = 'credential'`) carry over unchanged: same
  Better Auth hasher. Sign in with a known test account on a dev branch before deploying.

## 4. Sign-in links in flight at the deploy

The stack stores magic-link tokens hashed and pins a newer Better Auth than cc runs. **Links issued
before the deploy are refused after it.** Anyone who asked for a link in the last 15 minutes (the
link lifetime) has to ask again. Deploy outside busy hours, and say so to cc's users if any are
likely to be signing in.
