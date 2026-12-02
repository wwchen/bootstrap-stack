import { authTables } from "../../../src/auth/better-auth/tables.ts";

/** The auth tables with the user table named `user`, as cc keeps it. */
export const { appUser, session, account, verification } = authTables({ userTable: "user" });
