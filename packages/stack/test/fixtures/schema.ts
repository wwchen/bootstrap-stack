import { pgTable, serial, text } from "drizzle-orm/pg-core";
import { authTables } from "../../src/auth/better-auth/tables.ts";
import { connectionTable } from "../../src/connections/table.ts";

/** The package's fixture schema: the auth tables as an app re-exports them, and one app table. */
export const { appUser, session, account, verification } = authTables();
export const connection = connectionTable(appUser);

export const notes = pgTable("notes", {
  id: serial("id").primaryKey(),
  body: text("body").notNull(),
});
