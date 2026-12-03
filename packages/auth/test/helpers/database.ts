import { createRequire } from "node:module";
import { createServer } from "node:net";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool, type PoolClient } from "pg";

/**
 * A throwaway in-memory PGlite per test file, served over the wire protocol and migrated from the committed migrations. Test-only: the package ships no database code.
 *
 * PGlite serves exactly one connection, and after any SQL error the server drops that connection and briefly resets the next one, so a refused or reset checkout is retried for a few seconds.
 */
export type TestDatabase = {
  db: NodePgDatabase;
  url: string;
  stop(): Promise<void>;
};

const RETRY_FOR_MS = 5_000;
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

function refused(error: unknown): boolean {
  const code = (error as { code?: string } | null)?.code;
  if (code === "ECONNREFUSED" || code === "ECONNRESET") return true;
  return error instanceof Error && /Connection terminated unexpectedly/.test(error.message);
}

// Probed before it is handed out, so a connection lost to the teardown fails where a retry is safe.
async function usable(client: PoolClient): Promise<PoolClient> {
  try {
    await client.query("select 1");
    return client;
  } catch (error) {
    client.release(error instanceof Error ? error : true);
    throw error;
  }
}

class RetryingPool extends Pool {
  override connect(): Promise<PoolClient>;
  override connect(callback: Parameters<Pool["connect"]>[0] & object): void;
  override connect(callback?: (error: Error | undefined, ...rest: never[]) => void): unknown {
    const connect = super.connect as (callback?: unknown) => unknown;
    const checkout = async (): Promise<PoolClient> => {
      const deadline = Date.now() + RETRY_FOR_MS;
      for (;;) {
        try {
          return await usable(await (connect.call(this) as Promise<PoolClient>));
        } catch (error) {
          if (!refused(error) || Date.now() >= deadline) throw error;
          await sleep(50);
        }
      }
    };
    if (!callback) return checkout();
    checkout().then(
      (client) =>
        callback(
          undefined,
          client as never,
          ((release?: unknown) => client.release(release as never)) as never,
        ),
      (error: Error) => callback(error, undefined as never, (() => {}) as never),
    );
    return undefined;
  }
}

async function freePort(host: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, host, () => {
      const address = probe.address();
      if (address === null || typeof address === "string") {
        probe.close();
        reject(new Error("could not find a free port"));
        return;
      }
      probe.close(() => resolve(address.port));
    });
  });
}

export async function startTestDatabase(opts: { migrationsFolder: string }): Promise<TestDatabase> {
  const require = createRequire(import.meta.url);
  const { PGlite } = require("@electric-sql/pglite") as typeof import("@electric-sql/pglite");
  const { PGLiteSocketServer } =
    require("@electric-sql/pglite-socket") as typeof import("@electric-sql/pglite-socket");
  const host = "127.0.0.1";
  const port = await freePort(host);
  const pglite = await PGlite.create();
  const server = new PGLiteSocketServer({ db: pglite, host, port, maxConnections: 1 });
  await server.start();
  const url = `postgres://postgres@${host}:${port}/postgres`;

  const pool = new RetryingPool({
    connectionString: url,
    max: 1,
    connectionTimeoutMillis: 5_000,
    idleTimeoutMillis: 100,
  });
  // An idle client's socket can die between tests; the pool retires it and the next query reports anything real.
  pool.on("error", () => {});
  const db = drizzle(pool);
  const stop = async () => {
    try {
      await pool.end();
    } finally {
      await server.stop();
      await pglite.close();
    }
  };

  try {
    await migrate(db, { migrationsFolder: opts.migrationsFolder });
  } catch (error) {
    await stop().catch(() => {});
    throw error;
  }
  return { db, url, stop };
}
