import { describe, expect, expectTypeOf, it, vi } from "vitest";
import { z } from "zod";
import type { Gate, GateResult } from "../src/index.ts";
import {
  ApiError,
  apiHandler,
  NotFoundError,
  PathIdError,
  readJson,
  requirePathId,
} from "../src/next/index.ts";

type Principal = { id: string };
const gate =
  (r: GateResult<Principal>): Gate<Principal> =>
  async () =>
    r;
const signedIn = gate({ ok: true, principal: { id: "u1" } });

const URL_ = "https://app.test/api/things";
const json = { "content-type": "application/json", origin: "https://app.test" };
const post = (headers: Record<string, string> = json, url = URL_) =>
  new Request(url, { method: "POST", headers, body: "{}" });

const ok = async () => Response.json({ fine: true });

describe("apiHandler", () => {
  it("answers the gate's 401 as unauthenticated, and never calls the handler", async () => {
    const fn = vi.fn(ok);
    const res = await apiHandler({ gate: gate({ ok: false, status: 401 }), label: "GET /t" }, fn)(
      new Request(URL_),
      {},
    );
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({
      error: { code: "unauthenticated", message: "Sign in to continue." },
    });
    expect(fn).not.toHaveBeenCalled();
  });

  it("answers the gate's 404 as not_found, never 403", async () => {
    const fn = vi.fn(ok);
    const res = await apiHandler({ gate: gate({ ok: false, status: 404 }), label: "GET /t" }, fn)(
      new Request(URL_),
      {},
    );
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: { code: "not_found", message: "Not found." } });
    expect(fn).not.toHaveBeenCalled();
  });

  it("passes the request method to the gate", async () => {
    const check = vi.fn(signedIn);
    await apiHandler({ gate: check, label: "PATCH /t" }, ok)(
      new Request(URL_, { method: "PATCH", headers: json, body: "{}" }),
      {},
    );
    expect(check.mock.calls[0]?.[1]).toEqual({ method: "PATCH" });
  });

  it("answers a 403 gate as read_only, and never calls the handler", async () => {
    const fn = vi.fn(ok);
    const res = await apiHandler({ gate: gate({ ok: false, status: 403 }), label: "POST /t" }, fn)(
      post(),
      {},
    );
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({
      error: { code: "read_only", message: "This session may only read." },
    });
    expect(fn).not.toHaveBeenCalled();
  });

  it("hands the gate the request's headers, and the gate's principal to the handler", async () => {
    const check = vi.fn(signedIn);
    const fn = vi.fn(ok);
    const req = new Request(URL_, { headers: { cookie: "a=b" } });
    const ctx = { params: Promise.resolve({ id: "1" }) };
    const res = await apiHandler({ gate: check, label: "GET /t" }, fn)(req, ctx);
    expect(res.status).toBe(200);
    expect(check).toHaveBeenCalledWith(req.headers, { method: "GET" });
    expect(fn).toHaveBeenCalledWith(req, ctx, { id: "u1" });
  });

  it("types the handler's principal from the gate", () => {
    apiHandler({ gate: signedIn, label: "g" }, async (_req, _ctx, principal) => {
      expectTypeOf(principal).toEqualTypeOf<Principal>();
      return ok();
    });
  });

  it("answers a gate that throws as a 500 and logs the label", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const fn = vi.fn(ok);
    const broken: Gate<Principal> = async () => {
      throw new Error("session store unreachable");
    };
    const res = await apiHandler({ gate: broken, label: "GET /gated" }, fn)(new Request(URL_), {});
    const text = await res.text();
    expect(res.status).toBe(500);
    expect(JSON.parse(text)).toEqual({
      error: { code: "internal_error", message: expect.any(String) },
    });
    expect(text).not.toContain("unreachable");
    expect(spy.mock.calls[0]?.[0]).toContain("GET /gated");
    expect(fn).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it("answers 415 to a mutation that is not JSON, such as a form post", async () => {
    const fn = vi.fn(ok);
    const res = await apiHandler({ gate: signedIn, label: "p" }, fn)(
      post({ "content-type": "application/x-www-form-urlencoded", origin: "https://app.test" }),
      {},
    );
    expect(res.status).toBe(415);
    expect(fn).not.toHaveBeenCalled();
  });

  it("accepts a same-origin mutation with no body at all, such as a plain DELETE", async () => {
    const del = (headers: Record<string, string>) =>
      new Request(URL_, { method: "DELETE", headers });
    const fn = vi.fn(ok);
    const handler = apiHandler({ gate: signedIn, label: "d" }, fn);
    expect((await handler(del({ origin: "https://app.test" }), {})).status).toBe(200);
    expect(
      (await handler(del({ origin: "https://app.test", "content-length": "0" }), {})).status,
    ).toBe(200);
    // Still same-origin only.
    expect((await handler(del({ origin: "https://evil.test" }), {})).status).toBe(403);
    // A body that isn't JSON is still refused, with or without a declared type.
    expect(
      (await handler(del({ origin: "https://app.test", "content-type": "text/plain" }), {})).status,
    ).toBe(415);
    expect(
      (await handler(del({ origin: "https://app.test", "content-length": "5" }), {})).status,
    ).toBe(415);
    expect(
      (await handler(del({ origin: "https://app.test", "transfer-encoding": "chunked" }), {}))
        .status,
    ).toBe(415);
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it("accepts JSON with a charset parameter", async () => {
    const res = await apiHandler({ gate: signedIn, label: "p" }, ok)(
      post({ "content-type": "application/json; charset=utf-8", origin: "https://app.test" }),
      {},
    );
    expect(res.status).toBe(200);
  });

  it("answers 403 to a cross-origin mutation", async () => {
    const fn = vi.fn(ok);
    const handler = apiHandler({ gate: signedIn, label: "p" }, fn);
    const res = await handler(
      post({ "content-type": "application/json", origin: "https://evil.test" }),
      {},
    );
    expect(res.status).toBe(403);
    expect(fn).not.toHaveBeenCalled();
  });

  it("refuses a mutation with neither Origin nor Sec-Fetch-Site, and accepts Sec-Fetch-Site: same-origin", async () => {
    const handler = apiHandler({ gate: signedIn, label: "p" }, ok);
    expect((await handler(post({ "content-type": "application/json" }), {})).status).toBe(403);
    const same = { "content-type": "application/json", "sec-fetch-site": "same-origin" };
    expect((await handler(post(same), {})).status).toBe(200);
    const cross = { "content-type": "application/json", "sec-fetch-site": "cross-site" };
    expect((await handler(post(cross), {})).status).toBe(403);
  });

  it("judges the Origin against the forwarded host behind a proxy", async () => {
    const handler = apiHandler({ gate: signedIn, label: "p" }, ok);
    const behind = post(
      { ...json, "x-forwarded-host": "app.test" },
      "http://internal:3000/api/things",
    );
    expect((await handler(behind, {})).status).toBe(200);
  });

  it("does not check content type or origin on GET and HEAD", async () => {
    const handler = apiHandler({ gate: signedIn, label: "g" }, ok);
    for (const method of ["GET", "HEAD"]) {
      const res = await handler(
        new Request(URL_, { method, headers: { origin: "https://evil.test" } }),
        {},
      );
      expect(res.status).toBe(200);
    }
  });

  it("lets no bearer secret past a gate that refuses", async () => {
    const res = await apiHandler({ gate: gate({ ok: false, status: 401 }), label: "g" }, ok)(
      new Request(URL_, { headers: { authorization: "Bearer cron-secret" } }),
      {},
    );
    expect(res.status).toBe(401);
  });

  it("maps an unexpected error to a generic 500 that echoes nothing", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const handler = apiHandler({ gate: signedIn, label: "GET /boom" }, async () => {
      throw new Error("password=hunter2 at /srv/secret.ts");
    });
    const res = await handler(new Request(URL_), {});
    const text = await res.text();
    expect(res.status).toBe(500);
    expect(JSON.parse(text)).toEqual({
      error: { code: "internal_error", message: expect.any(String) },
    });
    expect(text).not.toContain("hunter2");
    expect(text).not.toContain("secret.ts");
    expect(spy.mock.calls[0]?.[0]).toContain("GET /boom");
    spy.mockRestore();
  });

  // The auth package's `ReadOnlySessionError`, told by its name: the core does not import the auth package.
  it("answers an error named ReadOnlySessionError as 403 read_only, and logs nothing", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    class ReadOnlySessionError extends Error {
      constructor() {
        super("This session may only read.");
        this.name = "ReadOnlySessionError";
      }
    }
    const handler = apiHandler({ gate: signedIn, label: "POST /things" }, async () => {
      throw new ReadOnlySessionError();
    });
    const res = await handler(post(), {});
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({
      error: { code: "read_only", message: "This session may only read." },
    });
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it("answers any other error as a 500 whatever its message", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const handler = apiHandler({ gate: signedIn, label: "POST /things" }, async () => {
      throw new Error("This session may only read.");
    });
    const res = await handler(post(), {});
    expect(res.status).toBe(500);
    expect((await res.json()).error.code).toBe("internal_error");
    spy.mockRestore();
  });

  it("maps an ApiError to its own status, code and message", async () => {
    const handler = apiHandler({ gate: signedIn, label: "g" }, async () => {
      throw new ApiError(409, "conflict", "That name is taken.");
    });
    const res = await handler(new Request(URL_), {});
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      error: { code: "conflict", message: "That name is taken." },
    });
  });

  it("answers a body readJson's schema rejects with 422 invalid_input, the issues as details", async () => {
    const body = z.object({ name: z.string().min(1), tags: z.array(z.string()) });
    const handler = apiHandler({ gate: signedIn, label: "p" }, async (req) => {
      const parsed = await readJson(req, body);
      expectTypeOf(parsed).toEqualTypeOf<{ name: string; tags: string[] }>();
      return ok();
    });
    const res = await handler(
      new Request(URL_, {
        method: "POST",
        headers: json,
        body: JSON.stringify({ name: "", tags: ["a", 7], secret: "hunter2" }),
      }),
      {},
    );
    expect(res.status).toBe(422);
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({
      error: {
        code: "invalid_input",
        message: expect.any(String),
        details: [
          { path: "name", message: expect.any(String) },
          { path: "tags.1", message: expect.any(String) },
        ],
      },
    });
    expect(text).not.toContain("hunter2");
  });

  it("answers a body readJson cannot parse as JSON with 400 invalid_json", async () => {
    const handler = apiHandler({ gate: signedIn, label: "p" }, async (req) => {
      await readJson(req);
      return ok();
    });
    const res = await handler(
      new Request(URL_, { method: "POST", headers: json, body: "{not json" }),
      {},
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error: { code: "invalid_json", message: expect.any(String) },
    });
  });

  it("returns the parsed body, and passes on what the schema's own code throws", async () => {
    const req = () =>
      new Request(URL_, { method: "POST", headers: json, body: JSON.stringify({ n: 2 }) });
    expect(await readJson(req())).toEqual({ n: 2 });
    expect(await readJson(req(), z.object({ n: z.number() }))).toEqual({ n: 2 });
    const broken = z.object({ n: z.number() }).transform(() => {
      throw new Error("bug in the transform");
    });
    await expect(readJson(req(), broken)).rejects.toThrow("bug in the transform");
  });

  // Only the request body's own parse is the caller's fault. The same errors from the route's own code (bad stored JSON, a row that fails its schema) are bugs: logged, and an opaque 500.
  it.each([
    ["a SyntaxError", () => JSON.parse("{stored")],
    ["a ZodError", () => z.object({ internalColumn: z.string() }).parse({})],
  ])(
    "answers %s from the route's own code with a logged 500 that leaks nothing",
    async (_kind, fail) => {
      const spy = vi.spyOn(console, "error").mockImplementation(() => {});
      const handler = apiHandler({ gate: signedIn, label: "GET /own" }, async () => {
        fail();
        return ok();
      });
      const res = await handler(new Request(URL_), {});
      const text = await res.text();
      expect(res.status).toBe(500);
      expect(JSON.parse(text)).toEqual({
        error: { code: "internal_error", message: expect.any(String) },
      });
      expect(text).not.toContain("internalColumn");
      expect(spy.mock.calls[0]?.[0]).toContain("GET /own");
      spy.mockRestore();
    },
  );

  it("maps a NotFoundError, and a bad path id, to 404", async () => {
    const missing = apiHandler({ gate: signedIn, label: "g" }, async () => {
      throw new NotFoundError();
    });
    expect((await missing(new Request(URL_), {})).status).toBe(404);
    const bad = apiHandler({ gate: signedIn, label: "g" }, async () => {
      requirePathId("not-a-uuid");
      return ok();
    });
    expect((await bad(new Request(URL_), {})).status).toBe(404);
  });
});

describe("requirePathId", () => {
  it("returns a uuid and throws PathIdError for anything else", () => {
    const id = "0b1e1c8e-5b1a-4c43-9d57-3a2f7a1d9e10";
    expect(requirePathId(id)).toBe(id);
    expect(() => requirePathId("1")).toThrow(PathIdError);
    expect(new PathIdError()).toBeInstanceOf(NotFoundError);
  });
});
