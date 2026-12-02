import { createRequire } from "node:module";
import { createServer } from "node:net";
import { join } from "node:path";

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

/**
 * PGlite and pglite-socket are optional peers, loaded only here, on the PGlite path: a Postgres-only setup (`TEST_DATABASE_URL`) need not install them. With `from` (an app's root), both come from that app's own dependencies instead of this package's resolution, as one pair: pglite-socket then loads the same PGlite build it is handed.
 */
async function loadPglite(from?: string) {
  try {
    if (from !== undefined) {
      const require = createRequire(join(from, "package.json"));
      const { PGlite } = require("@electric-sql/pglite") as typeof import("@electric-sql/pglite");
      const { PGLiteSocketServer } =
        require("@electric-sql/pglite-socket") as typeof import("@electric-sql/pglite-socket");
      return { PGlite, PGLiteSocketServer };
    }
    const [{ PGlite }, { PGLiteSocketServer }] = await Promise.all([
      import("@electric-sql/pglite"),
      import("@electric-sql/pglite-socket"),
    ]);
    return { PGlite, PGLiteSocketServer };
  } catch (error) {
    throw new Error(
      from !== undefined
        ? "PGlite could not be loaded from the app: add @electric-sql/pglite and " +
            "@electric-sql/pglite-socket to its devDependencies and run `pnpm install`."
        : "PGlite could not be loaded: install @electric-sql/pglite and @electric-sql/pglite-socket " +
            "as devDependencies, or set TEST_DATABASE_URL to a Postgres server for the tests to use.",
      { cause: error },
    );
  }
}

/**
 * In-memory when `dataDir` is absent. `port` 0 (or absent) picks a free one. `resolveFrom` loads PGlite from that directory's dependencies (an app's root) rather than this package's.
 */
export async function startPgliteServer(
  options: { dataDir?: string; host?: string; port?: number; resolveFrom?: string } = {},
): Promise<PgliteServer> {
  const { PGlite, PGLiteSocketServer } = await loadPglite(options.resolveFrom);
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
