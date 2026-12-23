// The test database's `stop()` against the real PGlite and pglite-socket. The cleanup pglite-socket runs for a closed connection is queued by hand at the latest point the library can queue it, so nothing here depends on timing.
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import type { PGLiteSocketHandler } from "@electric-sql/pglite-socket";
import { sql } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { startTestDatabase } from "./helpers/database.ts";

// The module the helper loads, so the class is the one it constructs.
const { PGLiteSocketServer } = createRequire(import.meta.url)(
  "@electric-sql/pglite-socket",
) as typeof import("@electric-sql/pglite-socket");
type SocketServer = InstanceType<typeof PGLiteSocketServer>;

const migrationsFolder = fileURLToPath(new URL("./fixtures/drizzle", import.meta.url));

describe("startTestDatabase stop()", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("closes PGlite after the socket server has cleaned up a closed connection", async () => {
    const servers: SocketServer[] = [];
    const start = PGLiteSocketServer.prototype.start;
    vi.spyOn(PGLiteSocketServer.prototype, "start").mockImplementation(function (
      this: SocketServer,
    ) {
      servers.push(this);
      return start.call(this);
    });
    const database = await startTestDatabase({ migrationsFolder });
    const [server] = servers;

    // A query leaves its connection open in the pool, so the server holds that connection's handler (`handlers` is private at the type level only).
    await database.db.execute(sql`select 1`);
    const [handler] = (server as unknown as { handlers: Set<PGLiteSocketHandler> }).handlers;

    // pglite-socket handles a closed connection one tick later, by detaching its handler. The turn the server's `stop()` resolves in is the latest that tick can be queued.
    let cleanup: Promise<unknown> | undefined;
    const stop = server.stop.bind(server);
    vi.spyOn(server, "stop").mockImplementation(async () => {
      await stop();
      setImmediate(() => {
        cleanup = handler.detach(false).then(
          () => "cleaned up",
          (error: unknown) => error,
        );
      });
    });

    await database.stop();
    // One more tick, so a cleanup still queued when PGlite closed has run.
    await new Promise((resolve) => setImmediate(resolve));

    expect(await cleanup).toBe("cleaned up");
  });

  // Fake timers replace the global `setImmediate`, among the rest: a stop that waited on it would never end.
  it("stops while the test's timers are faked", async () => {
    const database = await startTestDatabase({ migrationsFolder });
    vi.useFakeTimers();
    await database.stop();
  }, 10_000);
});
