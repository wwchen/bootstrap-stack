import { attachDatabasePool } from "@vercel/functions";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { ExplainingPool } from "./explaining-pool.ts";
import { explicitSslMode } from "./ssl.ts";

/**
 * The one place a connection pool is created. Pass Neon's **pooled** URL (`-pooler`, PgBouncer in transaction mode); migrations use the direct endpoint and do not come through here. Reads no environment: the caller passes `url` and decides `pglite` (a loopback server outside production).
 */
export function createDb<S extends Record<string, unknown>>(opts: {
  url: string;
  schema: S;
  /** The URL is a PGlite server: one connection, retried and explained by `ExplainingPool`. */
  pglite?: boolean;
  /** Neon only: connections this instance may hold. Defaults to 5. */
  max?: number;
}): { db: NodePgDatabase<S>; pool: Pool } {
  const pglite = opts.pglite === true;
  const pool = new (pglite ? ExplainingPool : Pool)({
    // Neon: `sslmode=require` spelled out as the `verify-full` pg already applies (`ssl.ts`).
    connectionString: pglite ? opts.url : explicitSslMode(opts.url),
    // Neon: a Vercel instance serves a handful of concurrent requests, and many instances share Neon's pooler, so each holds few connections. PGlite allows exactly one.
    max: pglite ? 1 : (opts.max ?? 5),
    connectionTimeoutMillis: 5_000,
    // (PGlite: 100 ms, so its one connection is free for the next process almost at once.) Serverless instances are suspended between requests; a socket idle across a suspension comes back dead, so idle sockets are retired quickly rather than handed to the next query.
    idleTimeoutMillis: pglite ? 100 : 10_000,
  });

  // Vercel Fluid compute: lets the platform close idle clients before it suspends the instance, so connections do not leak against Neon's pooler. A no-op outside Vercel (dev, tests, scripts).
  attachDatabasePool(pool);

  // An unhandled `error` event on a pg Pool takes the whole process down — the web server and, worse, a cron route, which has to survive a database blip. Log it and let the pool retire the socket: the next checkout opens a fresh connection.
  pool.on("error", (error) => {
    console.error("[db] idle client error — the pool will retire this connection", error);
  });

  return { db: drizzle(pool, { schema: opts.schema }), pool };
}

export { ExplainingPool, PGLITE_HINT } from "./explaining-pool.ts";
export { databaseCheck } from "./health.ts";
export { migrationStatus } from "./migration-status.ts";
export { explicitSslMode } from "./ssl.ts";
export {
  assertDevDatabase,
  type DatabaseTargetOptions,
  endpointOf,
  isLoopbackUrl,
} from "./target.ts";
