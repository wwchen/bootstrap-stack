import { sql } from "drizzle-orm";
import { boolean, check, integer, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

/**
 * The auth tables, as Drizzle definitions the app re-exports from its own schema so drizzle-kit generates them into the app's one migration history. The package never migrates anything itself.
 *
 * **One user table.** Better Auth's user model *is* the app's user table (`app_user`, or the name the app passes, such as `user`): there is no second identity table to keep in sync, so removing a person cannot leave a sign-in-able account behind. App tables reference `appUser.id`, a uuid. `role` is declared to Better Auth as an additional field it never takes from a caller, and is set only by `users.ts`.
 *
 * Better Auth owns exactly the user, session, account and verification tables: no app column is ever added to them. `rate_limit` is the stack's own, where `createAuth` counts sign-in budgets (`./limits.ts`).
 */

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp("updated_at", { withTimezone: true }).notNull().defaultNow();

export function authTables<TUser extends string = "app_user">(opts: { userTable?: TUser } = {}) {
  // The name stays a literal type ("app_user", or the one the app passes, such as "user"): Drizzle keys a joined select's result by table name, so a plain `string` would merge every joined table's columns into one.
  const userTable = (opts.userTable ?? "app_user") as TUser;

  const appUser = pgTable(
    userTable,
    {
      id: uuid("id").primaryKey().defaultRandom(),
      name: text("name").notNull(),
      email: text("email").notNull().unique(),
      emailVerified: boolean("email_verified").notNull().default(false),
      image: text("image"),
      createdAt: createdAt(),
      updatedAt: updatedAt(),
      role: text("role").notNull().default("user"),
    },
    (t) => [
      // Every user has an email, trimmed and lower-cased, so the unique constraint is also case-insensitive. `users.add` normalises; this refuses any other path that does not.
      check(`${userTable}_email_normalised`, sql`${t.email} = lower(btrim(${t.email}))`),
    ],
  );

  const session = pgTable("session", {
    id: text("id").primaryKey(),
    token: text("token").notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: uuid("user_id")
      .notNull()
      .references(() => appUser.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  });

  const account = pgTable("account", {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => appUser.id, { onDelete: "cascade" }),
    // Better Auth's columns for a provider's tokens. The provider never fills them: Google is used to sign in, not to call Google (index.ts strips them before every write).
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at", { withTimezone: true }),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at", { withTimezone: true }),
    scope: text("scope"),
    password: text("password"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  });

  const verification = pgTable("verification", {
    id: text("id").primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  });

  // One row per budget: `key` is an HMAC of the bucket, so the table holds no address or email.
  const rateLimit = pgTable("rate_limit", {
    key: text("key").primaryKey(),
    count: integer("count").notNull(),
    windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
  });

  return { appUser, session, account, verification, rateLimit };
}

type AllAuthTables = ReturnType<typeof authTables>;

export type RateLimitTable = AllAuthTables["rateLimit"];

/** The tables `betterAuthProvider` takes. `rateLimit` is optional in this release: an app that has not added the table yet keeps sign-in limits per instance. */
export type AuthTables = Omit<AllAuthTables, "rateLimit"> & { rateLimit?: RateLimitTable };
