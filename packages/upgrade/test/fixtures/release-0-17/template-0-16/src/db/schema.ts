// The app's Drizzle schema: drizzle-kit generates every table here into `drizzle/`. Imported by the CLI with Node's type stripping: relative `.ts` imports only.
import { authTables } from "@wwchen/stack-auth/better-auth";

/** Sign-in's tables (users, sessions, linked accounts, link tokens, the record of admins acting as users). App tables reference `appUser.id`. */
export const { appUser, session, account, verification, assumeEvent } = authTables();
