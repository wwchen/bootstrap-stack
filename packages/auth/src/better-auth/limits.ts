import { createHmac } from "node:crypto";
import { sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { RATE_LIMIT_SWEEP_INTERVAL_MS, type RateLimitStore } from "../limits.ts";
import type { RateLimitTable } from "./tables.ts";

/**
 * Sign-in budgets counted in the `rate_limit` table, so a limit holds across every instance of the app.
 *
 * - The key is an HMAC of the bucket with the auth secret: the bucket names a client address (and could name an email), and the table keeps neither.
 * - One statement per hit: an upsert that starts a new window at 1 once the old one has passed, else adds 1, and returns the count. Postgres serialises concurrent upserts on one key, so no hit is lost and none is counted twice.
 * - The database's clock decides windows, so instances with drifting clocks agree.
 * - Expired rows are deleted as new ones are written, at most once a minute per store.
 */
export function databaseRateLimitStore(
  // biome-ignore lint/suspicious/noExplicitAny: the app's schema type is the app's; the table is ours.
  db: NodePgDatabase<any>,
  table: RateLimitTable,
  secret: string,
): RateLimitStore {
  let lastSweep = Number.NEGATIVE_INFINITY;

  return {
    async hit(bucket, limit, windowMs) {
      const key = createHmac("sha256", secret).update(bucket).digest("hex");
      const window = sql`(${windowMs}::double precision * interval '1 millisecond')`;
      const passed = sql`${table.windowStart} + ${window} <= now()`;

      const [row] = await db
        .insert(table)
        .values({ key, count: 1, windowStart: sql`now()` })
        .onConflictDoUpdate({
          target: table.key,
          set: {
            count: sql`case when ${passed} then 1 else ${table.count} + 1 end`,
            windowStart: sql`case when ${passed} then now() else ${table.windowStart} end`,
          },
        })
        .returning({
          count: table.count,
          retryAfterSeconds: sql<number>`greatest(ceil(extract(epoch from ${table.windowStart} + ${window} - now())), 1)::integer`,
        });
      if (row === undefined) throw new Error("rate_limit upsert returned no row");

      // The delete uses this hit's window: every budget `createAuth` spends shares one, so no live row is deleted.
      const now = Date.now();
      if (now - lastSweep >= RATE_LIMIT_SWEEP_INTERVAL_MS) {
        lastSweep = now;
        await db.delete(table).where(sql`${table.windowStart} < now() - ${window}`);
      }

      return row.count <= limit
        ? { allowed: true, retryAfterSeconds: 0 }
        : { allowed: false, retryAfterSeconds: row.retryAfterSeconds };
    },
  };
}
