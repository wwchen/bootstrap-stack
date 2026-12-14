import { and, eq, isNull } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { z } from "zod";
import { normaliseEmail } from "../email.ts";
import type { AuthProvider } from "../types.ts";
import type { AuthTables } from "./tables.ts";
import { appUserColumns, toAppUser } from "./users.ts";

/**
 * The provider's side of assuming a role: the acting state on a session row, the user lookups `createAuth` makes to start and resolve it, and the `assume_event` record. Every write is a query here, in-process: Better Auth declares the acting columns as fields it never takes from a caller, so nothing over HTTP sets them.
 *
 * Sessions are read from the database on every request (no cookie cache, no secondary storage), so a state written here is what the session's next read returns.
 */

const uuidSchema = z.uuid();

export function createAssume(
  // biome-ignore lint/suspicious/noExplicitAny: the app's schema type is the app's; these tables are ours.
  db: NodePgDatabase<any>,
  tables: AuthTables,
): AuthProvider["assume"] {
  const { appUser, session, assumeEvent } = tables;
  const columns = appUserColumns(appUser);

  return {
    async setState(sessionId, state) {
      await db
        .update(session)
        .set({
          impersonatingUserId: state.impersonatingUserId,
          viewAsUser: state.viewAsUser,
          updatedAt: new Date(),
        })
        .where(eq(session.id, sessionId));
    },

    async userById(id) {
      // Not a uuid is nobody, not a database error.
      if (!uuidSchema.safeParse(id).success) return null;
      const [row] = await db.select(columns).from(appUser).where(eq(appUser.id, id));
      return row ? toAppUser(row) : null;
    },

    async userByEmail(email) {
      const [row] = await db
        .select(columns)
        .from(appUser)
        .where(eq(appUser.email, normaliseEmail(email)));
      return row ? toAppUser(row) : null;
    },

    async record(event) {
      await db.insert(assumeEvent).values({
        sessionId: event.sessionId,
        actorUserId: event.actor?.id ?? null,
        actorEmail: event.actor?.email ?? null,
        targetUserId: event.target?.id ?? null,
        targetEmail: event.target?.email ?? null,
        kind: event.kind,
        mode: event.mode,
        environment: event.environment,
        clientAddress: event.clientAddress,
      });
    },

    async endRecords(sessionId) {
      await db
        .update(assumeEvent)
        .set({ endedAt: new Date() })
        .where(and(eq(assumeEvent.sessionId, sessionId), isNull(assumeEvent.endedAt)));
    },
  };
}
