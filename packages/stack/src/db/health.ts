import path from "node:path";
import { sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type { HealthCheck } from "../stack/contracts.ts";
import { migrationStatus } from "./migration-status.ts";

/**
 * The database's health check, for `healthRoute({ checks: [databaseCheck(db)] })`: `{ db: "up", migrations }` when `select 1` answers, `{ db: "down", migrations: "unknown" }` when it does not. `migrations` is `migrationStatus` against `migrationsFolder`, or `"unknown"` when that read fails.
 *
 * `migrationsFolder` defaults to `drizzle/` under the working directory; `withStack` traces `./drizzle/**` into `/api/health` so the folder exists in a deployment.
 */
export function databaseCheck(
  // biome-ignore lint/suspicious/noExplicitAny: any schema
  db: NodePgDatabase<any>,
  opts: { migrationsFolder?: string } = {},
): HealthCheck {
  const migrationsFolder = opts.migrationsFolder ?? path.join(process.cwd(), "drizzle");
  return {
    name: "database",
    async check() {
      try {
        await db.execute(sql`select 1`);
      } catch {
        return { db: "down", migrations: "unknown" };
      }
      const migrations = await migrationStatus(db, migrationsFolder).catch(() => "unknown");
      return { db: "up", migrations };
    },
  };
}
