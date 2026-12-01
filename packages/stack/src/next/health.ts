import path from "node:path";
import { sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { migrationStatus } from "../db/migration-status.ts";
import { bearerMatches } from "../http/guards.ts";

/**
 * Liveness, deliberately not readiness. The status is ALWAYS 200 while the process can answer: a
 * database blip must not make an uptime check report a healthy web process as down.
 *
 * Without the token the answer is `{ ok: true }` and the database is never touched, so an
 * anonymous caller cannot make the app query it. With `Authorization: Bearer $HEALTH_TOKEN` it
 * also reports `db` and `migrations`. `HEALTH_TOKEN` is its own secret, never `CRON_SECRET`.
 *
 * `export const GET = healthRoute({ db, token: env.HEALTH_TOKEN })`, with `dynamic =
 * "force-dynamic"`. `withStack` traces `./drizzle/**` into this route so the migrations folder
 * exists in a deployment.
 */
export function healthRoute(opts: {
  // biome-ignore lint/suspicious/noExplicitAny: any schema
  db?: NodePgDatabase<any>;
  /** Defaults to `drizzle/` under the working directory. */
  migrationsFolder?: string;
  token?: string;
}): (req: Request) => Promise<Response> {
  const migrationsFolder = opts.migrationsFolder ?? path.join(process.cwd(), "drizzle");
  // No-store: a cached liveness answer is not a liveness answer.
  const headers = { "cache-control": "no-store" };

  return async (req) => {
    if (!bearerMatches(req, opts.token)) return Response.json({ ok: true }, { headers });

    const { db } = opts;
    if (!db) return Response.json({ ok: true, db: "unknown", migrations: "unknown" }, { headers });

    try {
      await db.execute(sql`select 1`);
    } catch {
      return Response.json({ ok: true, db: "down", migrations: "unknown" }, { headers });
    }
    const migrations = await migrationStatus(db, migrationsFolder).catch(() => "unknown" as const);
    return Response.json({ ok: true, db: "up", migrations }, { headers });
  };
}
