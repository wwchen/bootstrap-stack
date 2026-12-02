import { readFileSync } from "node:fs";
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, describe, expect, it } from "vitest";
import "../src/db/testing/isolate.ts";
import { emptyDatabase } from "../src/cli/neon.ts";
import { startTestDatabase } from "../src/db/testing/index.ts";
import * as schema from "./fixtures/schema.ts";

const migrationsFolder = "test/fixtures/drizzle";
const fixtureMigrationCount = (
  JSON.parse(readFileSync(`${migrationsFolder}/meta/_journal.json`, "utf8")) as {
    entries: unknown[];
  }
).entries.length;

// The SQL `stack neon seed` runs on `seed-next`, against a real engine (PGlite, or Postgres with
// TEST_DATABASE_URL): a migrated database with rows everywhere, as a copy of production would be.
describe("emptyDatabase", () => {
  const stops: (() => Promise<void>)[] = [];
  afterAll(async () => {
    await Promise.all(stops.map((stop) => stop()));
  });

  it("drops every non-system schema with its rows, after which the migrations run from empty", async () => {
    const t = await startTestDatabase({ schema, migrationsFolder });
    stops.push(t.stop);
    const run = async (statement: string) =>
      (await t.db.execute(sql.raw(statement))).rows as Record<string, unknown>[];

    await t.db.insert(schema.notes).values({ body: "a friend's private note" });
    await run("CREATE SCHEMA neon_auth");
    await run("CREATE TABLE neon_auth.users_sync (email text)");
    await run("INSERT INTO neon_auth.users_sync VALUES ('friend@example.com')");
    await run("CREATE SCHEMA pgrst");
    await run("CREATE FUNCTION pgrst.pre_config() RETURNS void LANGUAGE sql AS 'SELECT'");

    // What a schema-only branch of a migrated production looks like to drizzle: every table, but
    // an empty journal. Migrating it as it stands re-runs 0000 into tables that exist.
    await run("DELETE FROM drizzle.__drizzle_migrations");
    await expect(migrate(t.db, { migrationsFolder })).rejects.toThrow();

    const dropped = await emptyDatabase(run);
    expect(dropped.sort()).toEqual(["drizzle", "neon_auth", "public"]);

    const left = await run(
      "SELECT nspname FROM pg_namespace WHERE nspname NOT LIKE 'pg\\_%' AND nspname <> 'information_schema' ORDER BY 1",
    );
    expect(left.map((r) => r.nspname)).toEqual(["pgrst", "public"]);

    await migrate(t.db, { migrationsFolder });
    expect(await t.db.select().from(schema.notes)).toEqual([]);
    const journal = await run("SELECT count(*)::int AS n FROM drizzle.__drizzle_migrations");
    // Every fixture migration ran again, from the first.
    expect(journal[0]?.n).toBe(fixtureMigrationCount);
  });

  // Large objects belong to the database, not to any schema: DROP SCHEMA leaves them, and a full
  // copy of production carries production's.
  it("unlinks every large object", async () => {
    const t = await startTestDatabase({ schema, migrationsFolder });
    stops.push(t.stop);
    const run = async (statement: string) =>
      (await t.db.execute(sql.raw(statement))).rows as Record<string, unknown>[];
    await run("SELECT lo_from_bytea(0, 'a friend''s scanned card'::bytea)");
    await run("SELECT lo_from_bytea(0, 'another'::bytea)");
    const count = async () =>
      (await run("SELECT count(*)::int AS n FROM pg_largeobject_metadata"))[0]?.n;
    expect(await count()).toBe(2);

    await emptyDatabase(run);
    expect(await count()).toBe(0);
  });

  // `auth` and `pgrst` are kept by name, as Neon's. An app's own table in one would carry
  // production's rows into the seed, so a relation there stops it before anything is dropped.
  it.each([
    ["a table", "CREATE TABLE auth.accounts (email text)"],
    ["a sequence", "CREATE SEQUENCE pgrst.counter"],
    [
      "a materialized view",
      "CREATE MATERIALIZED VIEW auth.emails AS SELECT 'a@example.com' AS email",
    ],
    [
      "a foreign table",
      "CREATE FOREIGN DATA WRAPPER stack_test_fdw; " +
        "CREATE SERVER stack_test_server FOREIGN DATA WRAPPER stack_test_fdw; " +
        "CREATE FOREIGN TABLE auth.remote_users (email text) SERVER stack_test_server",
    ],
  ])("refuses, dropping nothing, when a kept schema holds %s", async (_kind, create) => {
    const t = await startTestDatabase({ schema, migrationsFolder });
    stops.push(t.stop);
    const run = async (statement: string) =>
      (await t.db.execute(sql.raw(statement))).rows as Record<string, unknown>[];
    await run("CREATE SCHEMA IF NOT EXISTS auth");
    await run("CREATE SCHEMA IF NOT EXISTS pgrst");
    for (const statement of create.split("; ")) await run(statement);

    await expect(emptyDatabase(run)).rejects.toThrow(/auth|pgrst/);
    await t.db.insert(schema.notes).values({ body: "still here" });
    expect(await t.db.select().from(schema.notes)).toHaveLength(1);
  });
});
