import { createServer } from "node:net";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";

/**
 * PGlite served over the Postgres wire protocol, so the app's `pg` pool talks to it like any other
 * Postgres. Used by the test helper and a template's dev server.
 *
 * `1` because pglite-socket serialises every connection onto PGlite's single session: with more,
 * one connection's open transaction blocks the others and there is no per-connection isolation.
 * At the limit a second connection is refused outright, so a pool pointed at this server must use
 * `max: PGLITE_MAX_CONNECTIONS` and nothing may open another pool against it.
 */
export const PGLITE_MAX_CONNECTIONS = 1;

export type PgliteServer = {
  url: string;
  port: number;
  stop(): Promise<void>;
};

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

/** In-memory when `dataDir` is absent. `port` 0 (or absent) picks a free one. */
export async function startPgliteServer(
  options: { dataDir?: string; host?: string; port?: number } = {},
): Promise<PgliteServer> {
  const host = options.host ?? "127.0.0.1";
  const port = options.port ? options.port : await freePort(host);

  const db = await PGlite.create(options.dataDir);
  const server = new PGLiteSocketServer({
    db,
    host,
    port,
    maxConnections: PGLITE_MAX_CONNECTIONS,
  });
  try {
    await server.start();
  } catch (error) {
    await db.close();
    throw error;
  }

  return {
    url: `postgres://postgres@${host}:${port}/postgres`,
    port,
    stop: async () => {
      await server.stop();
      await db.close();
    },
  };
}
