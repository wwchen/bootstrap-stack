import { pgTable, serial, text, uuid } from "drizzle-orm/pg-core";
import { connectionTable } from "../../src/connections/table.ts";

/** The package's fixture schema: a user table of the app's own, one app table, and the connections table. */
export const appUser = pgTable("app_user", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull().unique(),
});

export const notes = pgTable("notes", {
  id: serial("id").primaryKey(),
  body: text("body").notNull(),
});

export const connection = connectionTable(appUser);
