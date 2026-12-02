import { randomBytes } from "node:crypto";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { testDatabaseUrl } from "../../env/testing.ts";
import { createDb } from "../index.ts";
import { startPgliteServer } from "./pglite.ts";

/**
 * A throwaway Postgres per test file, migrated from the app's committed migrations with the
 * programmatic migrator.
 *
 * Two engines, one helper:
 * - default: an in-memory PGlite served over the wire protocol (no Docker, no image pull);
 * - `TEST_DATABASE_URL` set (a CI job with real Postgres): a fresh `t_<hex>` database on that
 *   server, dropped on `stop()`.
 *
 * **Never the development database.** Either way the test gets its own database, so a run cannot
 * see, change or truncate what `pnpm dev` is pointed at — and `url` is exposed so a test can
 * assert exactly that. PGlite allows one connection: a test must not open a second pool on `url`.
 */
export type TestDatabase<S extends Record<string, unknown>> = {
  db: NodePgDatabase<S>;
  /** The throwaway database's connection string — assert it is not `process.env.DATABASE_URL`. */
  url: string;
  stop: () => Promise<void>;
};

type Backend = { url: string; pglite: boolean; stop: () => Promise<void> };

async function startRealPostgres(adminUrl: string): Promise<Backend> {
  const name = `t_${randomBytes(8).toString("hex")}`;
  const admin = new Pool({ connectionString: adminUrl, max: 1 });
  try {
    await admin.query(`create database ${name}`);
  } catch (error) {
    await admin.end().catch(() => {});
    throw error;
  }

  const url = new URL(adminUrl);
  url.pathname = `/${name}`;

  return {
    url: url.toString(),
    pglite: false,
    stop: async () => {
      try {
        // `force` disconnects any straggler so the drop cannot fail on an open session.
        await admin.query(`drop database if exists ${name} with (force)`);
      } finally {
        await admin.end();
      }
    },
  };
}

async function startPglite(): Promise<Backend> {
  const server = await startPgliteServer({ port: 0 });
  return { url: server.url, pglite: true, stop: () => server.stop() };
}

export async function startTestDatabase<S extends Record<string, unknown>>(opts: {
  schema: S;
  migrationsFolder: string;
  /** A Postgres server to create the database on; defaults to `TEST_DATABASE_URL`, else PGlite. */
  adminUrl?: string;
}): Promise<TestDatabase<S>> {
  const adminUrl = opts.adminUrl ?? testDatabaseUrl();
  const backend = adminUrl ? await startRealPostgres(adminUrl) : await startPglite();

  // The same client path apps use. On real Postgres the pool is Neon-sized (`max` 5); PGlite gets
  // the retrying single-connection pool.
  const { db, pool } = createDb({ url: backend.url, schema: opts.schema, pglite: backend.pglite });
  // An idle client's socket can die between tests — PGlite drops it after a SQL error, and on real
  // Postgres `drop database … with (force)` terminates it (57P01) while `stop()` is ending the pool.
  // The pool retires the client either way; the next query reports anything real.
  pool.on("error", () => {});

  try {
    // The committed SQL migrations are the schema's history; the harness applies the same ones
    // production does rather than a parallel definition that could drift.
    await migrate(db, { migrationsFolder: opts.migrationsFolder });
  } catch (error) {
    // Do not leak the database (real Postgres) or the server and its open handles (PGlite).
    await pool.end().catch(() => {});
    await backend.stop().catch(() => {});
    throw error;
  }

  return {
    db,
    url: backend.url,
    stop: async () => {
      try {
        await pool.end();
      } finally {
        await backend.stop();
      }
    },
  };
}

export { PGLITE_MAX_CONNECTIONS, type PgliteServer, startPgliteServer } from "./pglite.ts";
