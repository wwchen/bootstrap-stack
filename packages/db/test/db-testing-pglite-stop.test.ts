// `startPgliteServer().stop()` against stand-ins for PGlite and pglite-socket, loaded through `resolveFrom` as an app's own dependencies. They record the order of the calls, so nothing here depends on timing.
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { startPgliteServer } from "../src/testing/pglite.ts";

describe("startPgliteServer stop()", () => {
  let app: string;

  afterEach(() => {
    rmSync(app, { recursive: true, force: true });
  });

  it("closes PGlite after the socket server has cleaned up a closed connection", async () => {
    // An app's root whose dependencies are the two stand-ins.
    app = mkdtempSync(join(tmpdir(), "pglite-stop-"));
    cpSync("test/fixtures/pglite-stand-ins", join(app, "node_modules", "@electric-sql"), {
      recursive: true,
    });
    const { events } = createRequire(join(app, "package.json"))("@electric-sql/pglite") as {
      events: string[];
    };

    const server = await startPgliteServer({ resolveFrom: app });
    await server.stop();
    // One more tick, so a cleanup that ran after PGlite closed is recorded too.
    await new Promise((resolve) => setImmediate(resolve));

    expect(events).toEqual(["server stopped", "connection cleaned up", "database closed"]);
  });
});
