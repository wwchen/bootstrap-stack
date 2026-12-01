import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import type { StackAuth } from "../src/auth/index.ts";
import type { Session } from "../src/auth/types.ts";
import {
  ApiError,
  apiHandler,
  NotFoundError,
  PathIdError,
  requirePathId,
} from "../src/next/index.ts";

const user = (role: "admin" | "user"): Session => ({
  user: { id: "u1", email: "a@b.co", name: null, role, createdAt: new Date() },
  expiresAt: new Date(Date.now() + 1000),
});

function authAs(session: Session | null) {
  const getSession = vi.fn(async (_headers?: Headers) => session);
  return { auth: { getSession } as unknown as StackAuth, getSession };
}

const URL_ = "https://app.test/api/things";
const json = { "content-type": "application/json", origin: "https://app.test" };
const post = (headers: Record<string, string> = json, url = URL_) =>
  new Request(url, { method: "POST", headers, body: "{}" });

const ok = async () => Response.json({ fine: true });

describe("apiHandler", () => {
  it("answers 401 with the envelope when there is no session", async () => {
    const fn = vi.fn(ok);
    const res = await apiHandler({ auth: authAs(null).auth, label: "GET /t" }, fn)(
      new Request(URL_),
      {},
    );
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({
      error: { code: "unauthenticated", message: expect.any(String) },
    });
    expect(fn).not.toHaveBeenCalled();
  });

  it("reads the session from the request's headers and passes it, the context and the request on", async () => {
    const { auth, getSession } = authAs(user("user"));
    const fn = vi.fn(ok);
    const req = new Request(URL_, { headers: { cookie: "a=b" } });
    const ctx = { params: Promise.resolve({ id: "1" }) };
    const res = await apiHandler({ auth, label: "GET /t" }, fn)(req, ctx);
    expect(res.status).toBe(200);
    expect(getSession).toHaveBeenCalledWith(req.headers);
    expect(fn).toHaveBeenCalledWith(req, ctx, expect.objectContaining({ user: expect.anything() }));
  });

  it("answers 404 to a non-admin on an admin route, and lets an admin in", async () => {
    const fn = vi.fn(ok);
    const denied = await apiHandler(
      { auth: authAs(user("user")).auth, label: "a", admin: true },
      fn,
    )(new Request(URL_), {});
    expect(denied.status).toBe(404);
    expect(fn).not.toHaveBeenCalled();
    const allowed = await apiHandler(
      { auth: authAs(user("admin")).auth, label: "a", admin: true },
      fn,
    )(new Request(URL_), {});
    expect(allowed.status).toBe(200);
  });

  it("answers 415 to a mutation that is not JSON, such as a form post", async () => {
    const fn = vi.fn(ok);
    const res = await apiHandler({ auth: authAs(user("user")).auth, label: "p" }, fn)(
      post({ "content-type": "application/x-www-form-urlencoded", origin: "https://app.test" }),
      {},
    );
    expect(res.status).toBe(415);
    expect(fn).not.toHaveBeenCalled();
  });

  it("accepts JSON with a charset parameter", async () => {
    const res = await apiHandler({ auth: authAs(user("user")).auth, label: "p" }, ok)(
      post({ "content-type": "application/json; charset=utf-8", origin: "https://app.test" }),
      {},
    );
    expect(res.status).toBe(200);
  });

  it("answers 403 to a cross-origin mutation", async () => {
    const fn = vi.fn(ok);
    const handler = apiHandler({ auth: authAs(user("user")).auth, label: "p" }, fn);
    const res = await handler(
      post({ "content-type": "application/json", origin: "https://evil.test" }),
      {},
    );
    expect(res.status).toBe(403);
    expect(fn).not.toHaveBeenCalled();
  });

  it("refuses a mutation with neither Origin nor Sec-Fetch-Site, and accepts Sec-Fetch-Site: same-origin", async () => {
    const handler = apiHandler({ auth: authAs(user("user")).auth, label: "p" }, ok);
    expect((await handler(post({ "content-type": "application/json" }), {})).status).toBe(403);
    const same = { "content-type": "application/json", "sec-fetch-site": "same-origin" };
    expect((await handler(post(same), {})).status).toBe(200);
    const cross = { "content-type": "application/json", "sec-fetch-site": "cross-site" };
    expect((await handler(post(cross), {})).status).toBe(403);
  });

  it("judges the Origin against the forwarded host behind a proxy", async () => {
    const handler = apiHandler({ auth: authAs(user("user")).auth, label: "p" }, ok);
    const behind = post(
      { ...json, "x-forwarded-host": "app.test" },
      "http://internal:3000/api/things",
    );
    expect((await handler(behind, {})).status).toBe(200);
  });

  it("does not check content type or origin on GET and HEAD", async () => {
    const handler = apiHandler({ auth: authAs(user("user")).auth, label: "g" }, ok);
    for (const method of ["GET", "HEAD"]) {
      const res = await handler(
        new Request(URL_, { method, headers: { origin: "https://evil.test" } }),
        {},
      );
      expect(res.status).toBe(200);
    }
  });

  it("never accepts the cron or health secrets as a session", async () => {
    const { auth } = authAs(null);
    const res = await apiHandler({ auth, label: "g" }, ok)(
      new Request(URL_, { headers: { authorization: "Bearer cron-secret" } }),
      {},
    );
    expect(res.status).toBe(401);
  });

  it("maps an unexpected error to a generic 500 that echoes nothing", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const handler = apiHandler(
      { auth: authAs(user("user")).auth, label: "GET /boom" },
      async () => {
        throw new Error("password=hunter2 at /srv/secret.ts");
      },
    );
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

  it("maps an ApiError to its own status, code and message", async () => {
    const handler = apiHandler({ auth: authAs(user("user")).auth, label: "g" }, async () => {
      throw new ApiError(409, "conflict", "That name is taken.");
    });
    const res = await handler(new Request(URL_), {});
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      error: { code: "conflict", message: "That name is taken." },
    });
  });

  it("maps a failed zod parse to 422 invalid_input with the issues as details", async () => {
    const body = z.object({ name: z.string().min(1), tags: z.array(z.string()) });
    const handler = apiHandler({ auth: authAs(user("user")).auth, label: "p" }, async (req) => {
      body.parse(await req.json());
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

  it("maps a body that is not JSON to 400 invalid_json", async () => {
    const handler = apiHandler({ auth: authAs(user("user")).auth, label: "p" }, async (req) => {
      await req.json();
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

  it("maps a NotFoundError, and a bad path id, to 404", async () => {
    const missing = apiHandler({ auth: authAs(user("user")).auth, label: "g" }, async () => {
      throw new NotFoundError();
    });
    expect((await missing(new Request(URL_), {})).status).toBe(404);
    const bad = apiHandler({ auth: authAs(user("user")).auth, label: "g" }, async () => {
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
