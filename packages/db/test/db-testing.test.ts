import { sql } from "drizzle-orm";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { startTestDatabase } from "../src/testing/index.ts";
import { startPgliteServer } from "../src/testing/pglite.ts";
import * as schema from "./fixtures/schema.ts";

const migrationsFolder = "test/fixtures/drizzle";
const PLACEHOLDER = "postgres://unused:unused@127.0.0.1:1/unused";

describe("startTestDatabase", () => {
  const stops: (() => Promise<void>)[] = [];
  afterAll(async () => {
    await Promise.all(stops.map((stop) => stop()));
  });

  it("migrates the schema and keeps two databases independent", async () => {
    const a = await startTestDatabase({ schema, migrationsFolder });
    const b = await startTestDatabase({ schema, migrationsFolder });
    stops.push(a.stop, b.stop);

    await a.db.insert(schema.notes).values({ body: "only in a" });
    expect(await a.db.select().from(schema.notes)).toHaveLength(1);
    expect(await b.db.select().from(schema.notes)).toHaveLength(0);
    expect(a.url).not.toBe(b.url);
  });

  it("is not the development database once isolate is imported", async () => {
    expect(process.env.DATABASE_URL).toBe(PLACEHOLDER);
    const t = await startTestDatabase({ schema, migrationsFolder });
    stops.push(t.stop);
    expect(t.url).not.toBe(process.env.DATABASE_URL);
  });

  // PGlite only: with TEST_DATABASE_URL the server is shared and keeps listening.
  it.skipIf(Boolean(process.env.TEST_DATABASE_URL))(
    "stop() releases the server: the port refuses connections afterwards",
    async () => {
      const t = await startTestDatabase({ schema, migrationsFolder });
      const { hostname, port } = new URL(t.url);
      await t.stop();
      const { createConnection } = await import("node:net");
      const refused = await new Promise<boolean>((resolve) => {
        const socket = createConnection({ host: hostname, port: Number(port) });
        socket.once("error", () => resolve(true));
        socket.once("connect", () => {
          socket.destroy();
          resolve(false);
        });
      });
      expect(refused).toBe(true);
    },
  );

  it.skipIf(!process.env.TEST_DATABASE_URL)(
    "uses a fresh t_<hex> database on TEST_DATABASE_URL and drops it on stop",
    async () => {
      const t = await startTestDatabase({ schema, migrationsFolder });
      const name = new URL(t.url).pathname.slice(1);
      expect(name).toMatch(/^t_[0-9a-f]{16}$/);
      await t.db.insert(schema.notes).values({ body: "x" });
      await t.stop();

      const other = await startTestDatabase({ schema, migrationsFolder });
      try {
        const rows = await other.db.execute(sql`select 1 from pg_database where datname = ${name}`);
        expect(rows.rows).toHaveLength(0);
      } finally {
        await other.stop();
      }
    },
  );
});

describe("startPgliteServer", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("serves a loopback URL on the requested port and stops", async () => {
    const server = await startPgliteServer({ port: 0 });
    expect(new URL(server.url).hostname).toBe("127.0.0.1");
    await server.stop();
  });

  // Fake timers replace the global `setImmediate`, among the rest: a stop that waited on it would never end.
  it("stops while the test's timers are faked", async () => {
    const server = await startPgliteServer({ port: 0 });
    vi.useFakeTimers();
    await server.stop();
  }, 10_000);
});
