import { pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import type { AuthTables } from "../auth/better-auth/tables.ts";

/**
 * The `connection` table: an account at another service that a signed-in person connected so the
 * app can work on their behalf (ifttt's Foursquare). The app re-exports it from its schema next to
 * the auth tables, so drizzle-kit generates it into the app's own migrations.
 *
 * - One connection per person per provider (reconnecting replaces the token).
 * - One person per provider account (`subject`): an account already connected to someone else is
 *   refused, so two people can never share one account's data.
 * - Removing the person removes their connections (the foreign key cascades in the same statement).
 * - `token` is only ever ciphertext (`crypto.ts`).
 */
export function connectionTable(appUser: AuthTables["appUser"]) {
  return pgTable(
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
}

export type ConnectionTable = ReturnType<typeof connectionTable>;
