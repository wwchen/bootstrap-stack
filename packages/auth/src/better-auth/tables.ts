import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

/**
 * The auth tables, as Drizzle definitions the app re-exports from its own schema so drizzle-kit generates them into the app's one migration history. The package never migrates anything itself.
 *
 * **One user table.** Better Auth's user model *is* the app's user table (`app_user`, or the name the app passes, such as `user`): there is no second identity table to keep in sync, so removing a person cannot leave a sign-in-able account behind. App tables reference `appUser.id`, a uuid. `role` is declared to Better Auth as an additional field it never takes from a caller, and is set only by `users.ts`.
 *
 * Better Auth owns the user, session, account and verification tables. Sign-in's own columns on `session` (the acting state) are declared to it as fields it never takes from a caller, and only the stack writes them.
 *
 * **`assume_event`** is sign-in's record of each time an admin views the app as a user or impersonates someone. Better Auth never reads it.
 *
 * **`sign_up_limit`** counts the sign-in mails an app with sign-up open has sent: one row per address-and-window and one per day, each holding a count. An address is stored only as a keyed hash, so the table holds no address. Only an app with sign-up open exports it from its schema; an invite-only app's database never has it.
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
    // The acting state: whom this session's admin is impersonating, if anyone. Removing that user ends the impersonation, not the session.
    impersonatingUserId: uuid("impersonating_user_id").references(() => appUser.id, {
      onDelete: "set null",
    }),
    // The admin is viewing the app as a user would see it.
    viewAsUser: boolean("view_as_user").notNull().default(false),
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

  const assumeEvent = pgTable(
    "assume_event",
    {
      id: uuid("id").primaryKey().defaultRandom(),
      // Not a foreign key: the record outlives the session it was made in.
      sessionId: text("session_id"),
      // Both users by id and by email, so the record still names them once a user is removed.
      actorUserId: uuid("actor_user_id").references(() => appUser.id, { onDelete: "set null" }),
      actorEmail: text("actor_email"),
      targetUserId: uuid("target_user_id").references(() => appUser.id, { onDelete: "set null" }),
      targetEmail: text("target_email"),
      kind: text("kind").notNull(),
      mode: text("mode"),
      environment: text("environment").notNull(),
      clientAddress: text("client_address"),
      startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
      endedAt: timestamp("ended_at", { withTimezone: true }),
    },
    (t) => [index("assume_event_session_id_idx").on(t.sessionId)],
  );

  const signUpLimit = pgTable(
    "sign_up_limit",
    {
      // `address:<hex HMAC of the normalised address>` or `day`.
      key: text("key").notNull(),
      windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
      count: integer("count").notNull(),
    },
    (t) => [primaryKey({ columns: [t.key, t.windowStart] })],
  );

  return { appUser, session, account, verification, assumeEvent, signUpLimit };
}

/** The counting table of an app with sign-up open. */
export type SignUpLimitTable = ReturnType<typeof authTables>["signUpLimit"];

/** The tables `betterAuthProvider` takes: the five every app exports, and the counting table when sign-up is open. */
export type AuthTables = Pick<
  ReturnType<typeof authTables>,
  "appUser" | "session" | "account" | "verification" | "assumeEvent"
> & { signUpLimit?: SignUpLimitTable };
