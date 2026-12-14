// 0.14's step: admins view the app as a user and impersonate people, recorded in sign-in's `assumeEvent` table and allowed by the settings `stack sync` writes to `src/lib/assume.ts`. The app's schema exports the table, and its auth object passes the settings to `createAuth` and the table to `betterAuthProvider`. Each edit is a no-op on an app already moved.

export { authAssumeEdit } from "./auth.ts";
export { schemaAssumeEdit } from "./schema.ts";
