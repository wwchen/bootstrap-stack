import { authTables } from "@wwchen/stack-auth/better-auth";
import { pgTable, serial, text } from "drizzle-orm/pg-core";
import { connectionTable } from "../../src/connections/table.ts";

/** The package's fixture schema: the auth tables as an app re-exports them, and one app table. */
export const { appUser, session, account, verification, rateLimit } = authTables();
export const connection = connectionTable(appUser);

export const notes = pgTable("notes", {
  id: serial("id").primaryKey(),
  body: text("body").notNull(),
});
