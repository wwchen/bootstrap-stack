import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { databaseCheck } from "../src/index.ts";
import { startPgliteServer } from "../src/testing/pglite.ts";

/** Every pool `pg` constructs while a test runs. */
const pools = vi.hoisted(() => [] as unknown[]);
vi.mock("pg", async (importOriginal) => {
  const pg = await importOriginal<typeof import("pg")>();
  class CountedPool extends pg.Pool {
    constructor(...args: ConstructorParameters<typeof pg.Pool>) {
      super(...args);
      pools.push(this);
    }
  }
  return { ...pg, default: { ...pg, Pool: CountedPool }, Pool: CountedPool };
});

const migrations = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "fixtures",
  "migrations-two",
);

const stops: (() => Promise<void>)[] = [];
afterEach(async () => {
  pools.length = 0;
  await Promise.all(stops.splice(0).map((stop) => stop()));
});

/** A PGlite server on a loopback port: the database a development app's `DATABASE_URL` names. */
async function server(): Promise<string> {
  const pglite = await startPgliteServer();
  stops.push(pglite.stop);
  return pglite.url;
}

/** Nothing listens here, so a connection is refused at once. */
const DOWN = {
  DATABASE_URL: "postgres://unused:unused@127.0.0.1:1/unused",
  NODE_ENV: "production",
};

describe("databaseCheck", () => {
  it("is named database", () => {
    expect(databaseCheck(DOWN).name).toBe("database");
  });

  it("opens no pool until it is probed, then one pool across probes", async () => {
    const check = databaseCheck({ DATABASE_URL: await server() }, { migrationsFolder: migrations });
    expect(pools).toHaveLength(0);
    await check.check();
    expect(pools).toHaveLength(1);
    await check.check();
    expect(pools).toHaveLength(1);
  });

  it("reports the database up and pending migrations", async () => {
    const check = databaseCheck({ DATABASE_URL: await server() }, { migrationsFolder: migrations });
    expect(await check.check()).toEqual({ db: "up", migrations: "pending" });
  });

  it("reports an app with no migrations as current", async () => {
    const check = databaseCheck(
      { DATABASE_URL: await server() },
      { migrationsFolder: path.join(migrations, "..", "migrations-none") },
    );
    expect(await check.check()).toEqual({ db: "up", migrations: "current" });
  });

  it("reports unknown migrations when their status cannot be read", async () => {
    const check = databaseCheck(
      { DATABASE_URL: await server() },
      { migrationsFolder: path.join(migrations, "missing") },
    );
    expect(await check.check()).toEqual({ db: "up", migrations: "unknown" });
  });

  it("reports a database that cannot be reached as down, on every probe", async () => {
    const check = databaseCheck(DOWN, { migrationsFolder: migrations });
    expect(await check.check()).toEqual({ db: "down", migrations: "unknown" });
    expect(await check.check()).toEqual({ db: "down", migrations: "unknown" });
  });

  it("reports a URL that cannot be used as down, without throwing", async () => {
    const check = databaseCheck({ DATABASE_URL: "not a url", NODE_ENV: "production" });
    expect(await check.check()).toEqual({ db: "down", migrations: "unknown" });
  });
});
