import path from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { databaseCheck } from "../src/db/index.ts";
import type { HealthCheck } from "../src/index.ts";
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
  return drizzle(client) as never;
}

const call = (authorization?: string) =>
  new Request("https://app.test/api/health", {
    headers: authorization === undefined ? {} : { authorization },
  });

/** A check that answers `fields` and counts its runs. */
function fake(name: string, fields: Record<string, string>) {
  const check = vi.fn(async () => fields);
  return { name, check } satisfies HealthCheck;
}

describe("healthRoute", () => {
  it("answers 200 and runs no check without a valid token", async () => {
    const probe = fake("probe", { probe: "up" });
    const route = healthRoute({ token: "tok", checks: [probe] });
    for (const header of [undefined, "Bearer nope", "tok", "Bearer "]) {
      const res = await route(call(header));
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true });
      expect(res.headers.get("cache-control")).toBe("no-store");
    }
    expect(probe.check).not.toHaveBeenCalled();
  });

  it("never treats `Bearer undefined` as a token when none is configured", async () => {
    const probe = fake("probe", { probe: "up" });
    const route = healthRoute({ checks: [probe] });
    expect(await (await route(call("Bearer undefined"))).json()).toEqual({ ok: true });
    expect(probe.check).not.toHaveBeenCalled();
  });

  it("merges each check's fields, in order, for the token", async () => {
    const res = await healthRoute({
      token: "tok",
      checks: [fake("a", { a: "up", shared: "first" }), fake("b", { b: "up", shared: "second" })],
    })(call("Bearer tok"));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = await res.json();
    expect(body).toEqual({ ok: true, a: "up", shared: "second", b: "up" });
    expect(Object.keys(body)).toEqual(["ok", "a", "shared", "b"]);
  });

  it("reports a check that throws as unknown under its name, logs it, and still answers 200", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const broken: HealthCheck = {
      name: "queue",
      check: async () => {
        throw new Error("connection refused");
      },
    };
    const res = await healthRoute({ token: "tok", checks: [broken, fake("b", { b: "up" })] })(
      call("Bearer tok"),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, queue: "unknown", b: "up" });
    expect(spy.mock.calls[0]?.[0]).toContain("queue");
    spy.mockRestore();
  });

  it("answers { ok: true } for the token when it has no checks", async () => {
    const res = await healthRoute({ token: "tok" })(call("Bearer tok"));
    expect(await res.json()).toEqual({ ok: true });
  });
});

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

  it("joins the health response through healthRoute", async () => {
    const res = await healthRoute({
      token: "tok",
      checks: [databaseCheck(await memory(), { migrationsFolder: migrations })],
    })(call("Bearer tok"));
    expect(await res.json()).toEqual({ ok: true, db: "up", migrations: "pending" });
  });
});
