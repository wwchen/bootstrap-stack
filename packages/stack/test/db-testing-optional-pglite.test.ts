// PGlite is an optional peer: a Postgres-only setup (TEST_DATABASE_URL) does not install it. Here
// both packages are "missing" (their import throws, as Node's would), and each is recorded if loaded.
import { afterEach, describe, expect, it, vi } from "vitest";
import * as schema from "./fixtures/schema.ts";

const migrationsFolder = "test/fixtures/drizzle";
const PEERS = ["@electric-sql/pglite", "@electric-sql/pglite-socket"];

function withoutPglite(): string[] {
  const loaded: string[] = [];
  for (const name of PEERS) {
    vi.doMock(name, () => {
      loaded.push(name);
      throw Object.assign(new Error(`Cannot find package '${name}'`), {
        code: "ERR_MODULE_NOT_FOUND",
      });
    });
  }
  return loaded;
}

describe("@wwchen/stack/db/testing without PGlite installed", () => {
  afterEach(() => {
    for (const name of PEERS) vi.doUnmock(name);
    vi.resetModules();
  });

  it("loads, and the Postgres path never imports PGlite", async () => {
    const loaded = withoutPglite();
    const { startTestDatabase } = await import("../src/db/testing/index.ts");
    // A server that refuses: the Postgres path fails on connecting, not on a missing PGlite.
    await expect(
      startTestDatabase({
        schema,
        migrationsFolder,
        adminUrl: "postgres://u:p@127.0.0.1:1/postgres",
      }),
    ).rejects.toThrow(/ECONNREFUSED/);
    expect(loaded).toEqual([]);
  });

  it("the PGlite path names the packages to install, or TEST_DATABASE_URL", async () => {
    withoutPglite();
    const { startPgliteServer } = await import("../src/db/testing/index.ts");
    const failure = startPgliteServer({ port: 0 });
    await expect(failure).rejects.toThrow(/@electric-sql\/pglite and @electric-sql\/pglite-socket/);
    await expect(failure).rejects.toThrow(/TEST_DATABASE_URL/);
  });
});
