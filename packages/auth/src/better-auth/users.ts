import { randomUUID } from "node:crypto";
import { asc, eq } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { z } from "zod";
import { normaliseEmail } from "../email.ts";
import type { AppUser, AuthProvider, Role } from "../types.ts";
import type { AuthTables } from "./tables.ts";

/**
 * Who gets in. Invite-only, sign-in never creates a user, so a person exists because an admin added their email here (from a dashboard, or `stack user:create`); they then sign in with a magic link or Google like anyone else. With sign-up open (`signUp` on the provider), opening an emailed link or signing in with a verified Google address also creates a user, with role `user`; everything here applies to them alike. Removing a person deletes their user row, sessions and accounts in one transaction, so a cookie they still hold stops working on their next request.
 *
 * The app always has an admin once it has one: any change that would leave none is refused inside the transaction that holds a lock on the admin rows, so two concurrent demotions cannot both succeed.
 */

export class DuplicateUserError extends Error {
  constructor(email: string) {
    super(`A user with the email ${email} already exists`);
    this.name = "DuplicateUserError";
  }
}

export class LastAdminError extends Error {
  constructor() {
    super("There must be at least one admin");
    this.name = "LastAdminError";
  }
}

export class UserNotFoundError extends Error {
  constructor() {
    super("User not found");
    this.name = "UserNotFoundError";
  }
}

export { normaliseEmail };

const emailSchema = z.email();
const uuidSchema = z.uuid();

// biome-ignore lint/suspicious/noExplicitAny: the app's schema type is the app's; these tables are ours.
type Database = NodePgDatabase<any>;
type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

const toRole = (role: string): Role => (role === "admin" ? "admin" : "user");

/** The columns of an `AppUser`, to select from the user table. */
export const appUserColumns = (appUser: AuthTables["appUser"]) => ({
  id: appUser.id,
  email: appUser.email,
  name: appUser.name,
  role: appUser.role,
  createdAt: appUser.createdAt,
});

/** A row selected with `appUserColumns`, as an `AppUser`: being admin is granted, never assumed. */
export const toAppUser = (row: {
  id: string;
  email: string;
  name: string;
  role: string;
  createdAt: Date;
}): AppUser => ({
  ...row,
  role: toRole(row.role),
});

export function createUsers(db: Database, tables: AuthTables): AuthProvider["users"] {
  const { appUser, session, account } = tables;
  const columns = appUserColumns(appUser);

  /** Locks every admin row for the rest of the transaction and returns their ids. */
  async function lockAdmins(tx: Transaction): Promise<string[]> {
    const admins = await tx
      .select({ id: appUser.id })
      .from(appUser)
      .where(eq(appUser.role, "admin"))
      .for("update");
    return admins.map((row) => row.id);
  }

  /** The target row, locked; `UserNotFoundError` when there is none (or the id is not a uuid). */
  async function lockTarget(tx: Transaction, userId: string): Promise<void> {
    if (!uuidSchema.safeParse(userId).success) throw new UserNotFoundError();
    const [target] = await tx
      .select({ id: appUser.id })
      .from(appUser)
      .where(eq(appUser.id, userId))
      .for("update");
    if (!target) throw new UserNotFoundError();
  }

  return {
    async add(rawEmail, role = "user") {
      const email = normaliseEmail(rawEmail);
      if (!emailSchema.safeParse(email).success) {
        throw new Error(`"${rawEmail}" is not a valid email address`);
      }
      const [inserted] = await db
        .insert(appUser)
        .values({
          id: randomUUID(),
          name: email.split("@")[0],
          email,
          // The admin vouches for the address by adding it; signing in proves it on first use.
          emailVerified: true,
          role,
        })
        .onConflictDoNothing({ target: appUser.email })
        .returning(columns);
      if (!inserted) throw new DuplicateUserError(email);
      return toAppUser(inserted);
    },

    async remove(userId) {
      await db.transaction(async (tx) => {
        const admins = await lockAdmins(tx);
        await lockTarget(tx, userId);
        if (admins.includes(userId) && admins.length <= 1) throw new LastAdminError();

        // The foreign keys cascade these too; deleting them by name keeps the guarantee — no session or linked account outlives the person — independent of the app's constraints.
        await tx.delete(session).where(eq(session.userId, userId));
        await tx.delete(account).where(eq(account.userId, userId));
        await tx.delete(appUser).where(eq(appUser.id, userId));
      });
    },

    async setRole(userId, role) {
      await db.transaction(async (tx) => {
        const admins = await lockAdmins(tx);
        await lockTarget(tx, userId);
        const isAdmin = admins.includes(userId);
        if ((role === "admin") === isAdmin) return;
        if (isAdmin && admins.length <= 1) throw new LastAdminError();

        await tx.update(appUser).set({ role, updatedAt: new Date() }).where(eq(appUser.id, userId));
      });
    },

    async list() {
      const rows = await db
        .select(columns)
        .from(appUser)
        .orderBy(asc(appUser.createdAt), asc(appUser.email));
      return rows.map(toAppUser);
    },
  };
}
