import { Pool, type PoolClient } from "pg";

/**
 * A `pg` Pool for PGlite (a local PGlite dev database, and the PGlite test database) — never built in production.
 *
 * PGlite over pglite-socket serves exactly one connection: a second client is refused, not queued,
 * and after any SQL error the server drops that connection and briefly resets the next one while it
 * tears the old one down. So a refused or reset checkout is retried for a few seconds — the other
 * holder (a script, the dev server, the socket being torn down) lets go within milliseconds — and
 * then fails with a hint that names the likely cause. `pool.query` checks out through
 * `connect(callback)`, so both call shapes go through one path.
 */

export const PGLITE_HINT =
  "Could not get the PGlite connection (it serves exactly one). Is the local PGlite database running? If it is, " +
  "another process (the dev server, a script) holds the connection — stop it or wait; or a query " +
  "inside a transaction used `db` instead of `tx`.";

const RETRY_FOR_MS = 5_000;
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

// The connection never became usable: refused, reset, or (on Linux) terminated by the server while
// it tears down the connection an earlier SQL error dropped. A SQL error is not one of these.
function refused(error: unknown): boolean {
  const code = (error as { code?: string } | null)?.code;
  if (code === "ECONNREFUSED" || code === "ECONNRESET") return true;
  return error instanceof Error && /Connection terminated unexpectedly/.test(error.message);
}

// A checked-out client is probed before it is handed out, so a connection lost to that teardown
// fails here — where it is safe to retry — rather than on the caller's statement.
async function usable(client: PoolClient): Promise<PoolClient> {
  try {
    await client.query("select 1");
    return client;
  } catch (error) {
    client.release(error instanceof Error ? error : true);
    throw error;
  }
}

export class ExplainingPool extends Pool {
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
          const timedOut =
            error instanceof Error && /timeout exceeded when trying to connect/.test(error.message);
          if (timedOut || (refused(error) && Date.now() >= deadline)) {
            throw new Error(PGLITE_HINT, { cause: error });
          }
          if (!refused(error)) throw error;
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
