import { authTables } from "../../src/better-auth/tables.ts";

/** The fixture schema: the auth tables as an app re-exports them. */
export const { appUser, session, account, verification, assumeEvent, signUpLimit } = authTables();
