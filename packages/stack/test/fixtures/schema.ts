import { pgTable, serial, text } from "drizzle-orm/pg-core";

/** The package's fixture schema. Task 6 adds `authTables()` here. */
export const notes = pgTable("notes", {
  id: serial("id").primaryKey(),
  body: text("body").notNull(),
});
