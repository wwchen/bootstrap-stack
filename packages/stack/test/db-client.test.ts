import { pgTable, serial, text } from "drizzle-orm/pg-core";
import { Pool } from "pg";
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

  it("spells out Neon's sslmode=require as the verify-full pg already applies", () => {
    const { pool } = make({
      url: "postgresql://u:p%40ss@ep-x-pooler.neon.tech/db?sslmode=require&channel_binding=require",
      schema,
    });
    const url = new URL(String(pool.options.connectionString));
    expect(url.searchParams.get("sslmode")).toBe("verify-full");
    expect(url.searchParams.get("channel_binding")).toBe("require");
    expect(url.password).toBe("p%40ss");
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
  const refused = () => Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" });
  const client = () => ({ query: vi.fn().mockResolvedValue({}), release: vi.fn() });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  // The parent's connect is stubbed, so the retry loop is exercised without real sockets.
  function stubConnect(impl: () => Promise<unknown>) {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout"] });
    return vi.spyOn(Pool.prototype, "connect").mockImplementation(impl as never);
  }

  it("retries a refused connect before the deadline and then succeeds", async () => {
    const ok = client();
    let attempts = 0;
    const connect = stubConnect(async () => {
      attempts += 1;
      if (attempts <= 2) throw refused();
      return ok;
    });
    const pool = new ExplainingPool({ connectionString: LOCAL, max: 1 });
    const checkout = pool.connect();
    await vi.advanceTimersByTimeAsync(1_000);
    await expect(checkout).resolves.toBe(ok);
    expect(connect).toHaveBeenCalledTimes(3);
  });

  it("fails with the PGlite hint only once the 5 s deadline has passed, after retrying", async () => {
    const connect = stubConnect(async () => {
      throw refused();
    });
    const pool = new ExplainingPool({ connectionString: LOCAL, max: 1 });
    const result = pool.connect().then(
      () => undefined,
      (error: Error) => error,
    );
    await vi.advanceTimersByTimeAsync(4_000);
    expect(connect.mock.calls.length).toBeGreaterThan(1);
    const before = connect.mock.calls.length;
    await vi.advanceTimersByTimeAsync(2_000);
    expect(connect.mock.calls.length).toBeGreaterThan(before);
    const error = await result;
    expect(error?.message).toBe(PGLITE_HINT);
    expect((error?.cause as { code?: string } | undefined)?.code).toBe("ECONNREFUSED");
  });

  it("does not retry an error that is not a refused connection", async () => {
    const connect = stubConnect(async () => {
      throw new Error("password authentication failed");
    });
    const pool = new ExplainingPool({ connectionString: LOCAL, max: 1 });
    await expect(pool.connect()).rejects.toThrow("password authentication failed");
    expect(connect).toHaveBeenCalledTimes(1);
  });
});
