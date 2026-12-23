import { createRequire } from "node:module";
import { join } from "node:path";
// The real `setImmediate`, bound as this module loads: a test's fake timers replace the global one, and a wait on that never ends.
import { setImmediate } from "node:timers";

/**
 * PGlite served over the Postgres wire protocol, so the app's `pg` pool talks to it like any other Postgres. Used by the test helper and a template's dev server.
 *
 * `1` because pglite-socket serialises every connection onto PGlite's single session: with more, one connection's open transaction blocks the others and there is no per-connection isolation. At the limit a second connection is refused outright, so a pool pointed at this server must use `max: PGLITE_MAX_CONNECTIONS` and nothing may open another pool against it.
 */
export const PGLITE_MAX_CONNECTIONS = 1;

export type PgliteServer = {
  url: string;
  port: number;
  stop(): Promise<void>;
};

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

  const db = await PGlite.create(options.dataDir);
  const server = new PGLiteSocketServer({
    db,
    host,
    // 0 lets the system pick a free port as the server binds, so servers started at once never race for one.
    port: options.port ?? 0,
    maxConnections: PGLITE_MAX_CONNECTIONS,
  });
  try {
    await server.start();
  } catch (error) {
    await db.close();
    throw error;
  }

  // The bound address, `host:port`, with the port the system picked.
  const port = Number(server.getServerConn().split(":").pop());
  return {
    url: `postgres://postgres@${host}:${port}/postgres`,
    port,
    stop: async () => {
      await server.stop();
      // pglite-socket handles a closed connection one tick later, and that cleanup reads the PGlite it was given: a PGlite already closed throws there, where nothing catches it. A tick queued once the server has stopped runs after any such cleanup.
      await new Promise((resolve) => setImmediate(resolve));
      await db.close();
    },
  };
}
