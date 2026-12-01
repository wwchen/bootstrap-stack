import { pgTable, serial, text } from "drizzle-orm/pg-core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createDb, ExplainingPool, PGLITE_HINT } from "../src/db/index.ts";

const schema = { things: pgTable("things", { id: serial("id").primaryKey(), name: text("name") }) };
const NEON = "postgres://u:p@ep-x-1-pooler.us-east-2.aws.neon.tech/db";
const LOCAL = "postgres://postgres@127.0.0.1:1/postgres";

const pools: { end(): Promise<void> }[] = [];
afterEach(async () => {
  await Promise.all(pools.splice(0).map((pool) => pool.end()));
});

function make(opts: Parameters<typeof createDb>[0]) {
  const made = createDb(opts);
  pools.push(made.pool);
  return made;
}

describe("createDb", () => {
  it("builds a plain pg pool of 5 with a 10 s idle timeout for Neon", () => {
    const { pool, db } = make({ url: NEON, schema });
    expect(pool).not.toBeInstanceOf(ExplainingPool);
    expect(pool.options.max).toBe(5);
    expect(pool.options.idleTimeoutMillis).toBe(10_000);
    expect(db).toBeDefined();
  });

  it("honours max for Neon", () => {
    expect(make({ url: NEON, schema, max: 2 }).pool.options.max).toBe(2);
  });

  it("builds an ExplainingPool of 1 with a 100 ms idle timeout for PGlite", () => {
    const { pool } = make({ url: LOCAL, schema, pglite: true });
    expect(pool).toBeInstanceOf(ExplainingPool);
    expect(pool.options.max).toBe(1);
    expect(pool.options.idleTimeoutMillis).toBe(100);
  });

  it("installs an error listener so an idle-client error cannot crash the process", () => {
    const { pool } = make({ url: NEON, schema });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => pool.emit("error", new Error("boom"))).not.toThrow();
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });
});

describe("ExplainingPool", () => {
  it("fails a refused connection with the PGlite hint after retrying", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout"] });
    try {
      const pool = new ExplainingPool({ connectionString: LOCAL, max: 1 });
      pools.push(pool);
      const result = pool.query("select 1").then(
        () => undefined,
        (error: Error) => error,
      );
      await vi.advanceTimersByTimeAsync(6_000);
      const error = await result;
      expect(error?.message).toBe(PGLITE_HINT);
      expect((error?.cause as { code?: string } | undefined)?.code).toBe("ECONNREFUSED");
    } finally {
      vi.useRealTimers();
    }
  });
});
