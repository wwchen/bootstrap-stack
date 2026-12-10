import { pgTable, serial, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";

/** The package's fixture schema: a user table of the app's own, one app table, and a table that references the user table. */
export const appUser = pgTable("app_user", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull().unique(),
});

export const notes = pgTable("notes", {
  id: serial("id").primaryKey(),
  body: text("body").notNull(),
});

/** A table with a foreign key to the user table and two unique constraints, as `0001_connection.sql` holds it. */
export const connection = pgTable(
  "connection",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => appUser.id, { onDelete: "cascade" }),
    provider: text("provider").notNull(),
    subject: text("subject").notNull(),
    name: text("name"),
    token: text("token").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("connection_user_provider").on(t.userId, t.provider),
    unique("connection_provider_subject").on(t.provider, t.subject),
  ],
);
