import path from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { healthRoute } from "../src/next/index.ts";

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
  const db = drizzle(client);
  // Counts calls and passes them through.
  const execute = vi.fn();
  const run = db.execute.bind(db);
  db.execute = ((...args: Parameters<typeof run>) => {
    execute();
    return run(...args);
  }) as typeof db.execute;
  return { db: db as never, execute };
}

const call = (authorization?: string) =>
  new Request("https://app.test/api/health", {
    headers: authorization === undefined ? {} : { authorization },
  });

describe("healthRoute", () => {
  it("answers 200 and touches no database without a valid token", async () => {
    const { db, execute } = await memory();
    const route = healthRoute({ db, migrationsFolder: migrations, token: "tok" });
    for (const header of [undefined, "Bearer nope", "tok", "Bearer "]) {
      const res = await route(call(header));
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true });
      expect(res.headers.get("cache-control")).toBe("no-store");
    }
    expect(execute).not.toHaveBeenCalled();
  });

  it("never treats `Bearer undefined` as a token when none is configured", async () => {
    const { db, execute } = await memory();
    const route = healthRoute({ db, migrationsFolder: migrations });
    expect(await (await route(call("Bearer undefined"))).json()).toEqual({ ok: true });
    expect(execute).not.toHaveBeenCalled();
  });

  it("reports the database and pending migrations for the token", async () => {
    const { db } = await memory();
    const res = await healthRoute({ db, migrationsFolder: migrations, token: "tok" })(
      call("Bearer tok"),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, db: "up", migrations: "pending" });
  });

  it("reports unknown migrations without a folder, and a down database as 200", async () => {
    const { db } = await memory();
    const noFolder = await healthRoute({ db, token: "tok" })(call("Bearer tok"));
    expect(await noFolder.json()).toEqual({ ok: true, db: "up", migrations: "unknown" });

    const broken = {
      execute: async () => {
        throw new Error("connection refused");
      },
    } as never;
    const res = await healthRoute({ db: broken, migrationsFolder: migrations, token: "tok" })(
      call("Bearer tok"),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, db: "down", migrations: "unknown" });
  });

  it("reports an unconfigured database as unknown", async () => {
    const res = await healthRoute({ token: "tok" })(call("Bearer tok"));
    expect(await res.json()).toEqual({ ok: true, db: "unknown", migrations: "unknown" });
  });
});
