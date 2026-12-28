import path from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterEach, describe, expect, it } from "vitest";
import { migrationStatus } from "../src/index.ts";

const fixtures = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures");
const one = path.join(fixtures, "migrations-one");
const two = path.join(fixtures, "migrations-two");

const clients: PGlite[] = [];
afterEach(async () => {
  await Promise.all(clients.splice(0).map((client) => client.close()));
});

function memory() {
  const client = new PGlite();
  clients.push(client);
  return drizzle(client);
}

// migrationStatus takes a NodePgDatabase; it only calls `execute`, which the PGlite driver shares.
const asNodePg = (db: ReturnType<typeof memory>) => db as never;

const unasked = { execute: () => Promise.reject(new Error("the database was asked")) };

describe("migrationStatus", () => {
  it("is pending when the journal table is missing (never migrated)", async () => {
    expect(await migrationStatus(asNodePg(memory()), two)).toBe("pending");
  });

  it("is pending when a migration file is unapplied", async () => {
    const db = memory();
    await migrate(db, { migrationsFolder: one });
    expect(await migrationStatus(asNodePg(db), two)).toBe("pending");
  });

  it("is current when every migration is applied", async () => {
    const db = memory();
    await migrate(db, { migrationsFolder: two });
    expect(await migrationStatus(asNodePg(db), two)).toBe("current");
  });

  it("is unknown when the query fails for another reason", async () => {
    const broken = { execute: () => Promise.reject(new Error("connection lost")) };
    expect(await migrationStatus(broken as never, two)).toBe("unknown");
  });

  it("is current when the journal has no migrations", async () => {
    expect(await migrationStatus(unasked as never, path.join(fixtures, "migrations-none"))).toBe(
      "current",
    );
  });

  it("is unknown when the journal has no entries at all", async () => {
    const folder = path.join(fixtures, "migrations-no-entries");
    expect(await migrationStatus(unasked as never, folder)).toBe("unknown");
  });

  it("is unknown when the migrations folder cannot be read", async () => {
    const db = memory();
    await migrate(db, { migrationsFolder: two });
    expect(await migrationStatus(asNodePg(db), path.join(fixtures, "nope"))).toBe("unknown");
  });
});
