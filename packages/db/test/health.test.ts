import path from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { afterEach, describe, expect, it } from "vitest";
import { databaseCheck } from "../src/index.ts";

const migrations = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "fixtures",
  "migrations-two",
);
const clients: PGlite[] = [];
afterEach(async () => {
  await Promise.all(clients.splice(0).map((client) => client.close()));
});

// Ready before use: closing a PGlite that is still starting up never returns.
async function memory() {
  const client = new PGlite();
  clients.push(client);
  await client.waitReady;
  return drizzle(client) as never;
}

describe("databaseCheck", () => {
  it("is named database", async () => {
    expect(databaseCheck(await memory()).name).toBe("database");
  });

  it("reports the database up and pending migrations", async () => {
    const check = databaseCheck(await memory(), { migrationsFolder: migrations });
    expect(await check.check()).toEqual({ db: "up", migrations: "pending" });
  });

  it("reports unknown migrations when their status cannot be read", async () => {
    const check = databaseCheck(await memory(), {
      migrationsFolder: path.join(migrations, "missing"),
    });
    expect(await check.check()).toEqual({ db: "up", migrations: "unknown" });
  });

  it("reports a database that cannot be queried as down", async () => {
    const broken = {
      execute: async () => {
        throw new Error("connection refused");
      },
    } as never;
    const check = databaseCheck(broken, { migrationsFolder: migrations });
    expect(await check.check()).toEqual({ db: "down", migrations: "unknown" });
  });
});
