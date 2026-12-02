import { describe, expect, it, vi } from "vitest";
import { cronRoute } from "../src/next/index.ts";

const call = (authorization?: string) =>
  new Request("https://app.test/api/cron/tick", {
    headers: authorization === undefined ? {} : { authorization },
  });

describe("cronRoute", () => {
  it("refuses everything when no secret is configured, even `Bearer undefined`", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const fn = vi.fn(async () => ({ ran: 1 }));
    for (const secret of [undefined, ""]) {
      const route = cronRoute(fn, { secret });
      for (const header of ["Bearer undefined", "Bearer ", "Bearer", undefined]) {
        expect((await route(call(header))).status).toBe(401);
      }
    }
    expect(fn).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("refuses a wrong secret, of any length, without logging what was presented", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const fn = vi.fn(async () => ({ ran: 1 }));
    const route = cronRoute(fn, { secret: "right-secret" });
    for (const header of ["Bearer wrong-secret", "Bearer x", "right-secret", undefined]) {
      expect((await route(call(header))).status).toBe(401);
    }
    expect(fn).not.toHaveBeenCalled();
    expect(JSON.stringify(warn.mock.calls)).not.toContain("wrong-secret");
    warn.mockRestore();
  });

  it("runs the job for the right secret and answers exactly what it returned", async () => {
    const route = cronRoute(async () => ({ materialised: 3, skipped: 1 }), {
      secret: "right-secret",
    });
    const res = await route(call("Bearer right-secret"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ materialised: 3, skipped: 1 });
  });

  it("answers 500 with the same counts while the job reports alerting: true", async () => {
    const route = cronRoute(async () => ({ processed: 3, failed: 1, alerting: true }), {
      secret: "s",
    });
    const res = await route(call("Bearer s"));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ processed: 3, failed: 1, alerting: true });
    for (const alerting of [false, "true", 1]) {
      const quiet = cronRoute(async () => ({ processed: 3, alerting }), { secret: "s" });
      expect((await quiet(call("Bearer s"))).status).toBe(200);
    }
  });

  it("answers an empty object when the job returns nothing", async () => {
    const route = cronRoute(async () => undefined, { secret: "s" });
    expect(await (await route(call("Bearer s"))).json()).toEqual({});
  });

  it("answers a generic 500 when the job throws", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const route = cronRoute(
      async () => {
        throw new Error("connect ECONNREFUSED db.internal:5432");
      },
      { secret: "s" },
    );
    const res = await route(call("Bearer s"));
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain("ECONNREFUSED");
    error.mockRestore();
  });
});
