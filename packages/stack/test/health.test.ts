import { describe, expect, it, vi } from "vitest";
import type { HealthCheck } from "../src/index.ts";
import { healthRoute } from "../src/next/index.ts";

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
