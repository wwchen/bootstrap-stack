import path from "node:path";
import type { HealthCheck } from "@wwchen/stack";
import { sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { createDb } from "./client.ts";
import { migrationStatus } from "./migration-status.ts";
import { isLoopbackUrl } from "./target.ts";

/**
 * The database's health check, in the generated `src/stack/health.ts`: `{ db: "up", migrations }` when `select 1` answers, `{ db: "down", migrations: "unknown" }` when the database cannot be reached. `migrations` is `migrationStatus` against `migrationsFolder`, or `"unknown"` when that read fails.
 *
 * It opens its own pool, with one connection (PGlite when `NODE_ENV` is not production and the URL is loopback), on its first probe, and reuses it: a request that is not probed never connects. It throws nothing out of a probe.
 *
 * `migrationsFolder` defaults to `drizzle/` under the working directory; the package's `tracing` has `withStack` trace `./drizzle/**` into `/api/health` so the folder exists in a deployment.
 */
export function databaseCheck(
  env: { DATABASE_URL: string; NODE_ENV?: string },
  opts: { migrationsFolder?: string } = {},
): HealthCheck {
  const migrationsFolder = opts.migrationsFolder ?? path.join(process.cwd(), "drizzle");
  let db: NodePgDatabase<Record<string, never>> | undefined;
  return {
    name: "database",
    async check() {
      try {
        db ??= createDb({
          url: env.DATABASE_URL,
          schema: {},
          pglite: env.NODE_ENV !== "production" && isLoopbackUrl(env.DATABASE_URL),
          max: 1,
        }).db;
        await db.execute(sql`select 1`);
      } catch {
        return { db: "down", migrations: "unknown" };
      }
      const migrations = await migrationStatus(db, migrationsFolder).catch(() => "unknown");
      return { db: "up", migrations };
    },
  };
}
