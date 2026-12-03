import { beforeEach, describe, expect, it, vi } from "vitest";
import { resetRateLimits } from "../src/http/rate-limit.ts";
import { createAuth, memoryRateLimitStore, type RateLimitStore } from "../src/index.ts";
import type { AuthProvider } from "../src/types.ts";
import { inServerAction } from "./helpers/server-action.ts";

const HOUR = 60 * 60 * 1000;

describe("memoryRateLimitStore", () => {
  it("allows `limit` hits, then refuses with a retry-after of at least a second", async () => {
    let now = 1_000_000;
    const store = memoryRateLimitStore({ now: () => now });

    expect(await store.hit("a", 2, HOUR)).toEqual({ allowed: true, retryAfterSeconds: 0 });
    expect(await store.hit("a", 2, HOUR)).toMatchObject({ allowed: true });
    now += HOUR - 400;
    const refused = await store.hit("a", 2, HOUR);
    expect(refused.allowed).toBe(false);
    expect(refused.retryAfterSeconds).toBe(1);
  });

  it("allows again in a new window and keeps buckets apart", async () => {
    let now = 0;
    const store = memoryRateLimitStore({ now: () => now });

    await store.hit("a", 1, HOUR);
    expect((await store.hit("a", 1, HOUR)).allowed).toBe(false);
    expect((await store.hit("b", 1, HOUR)).allowed).toBe(true);
    now += HOUR;
    expect((await store.hit("a", 1, HOUR)).allowed).toBe(true);
  });

  it("counts in its own buckets, one set per store", async () => {
    const one = memoryRateLimitStore();
    const two = memoryRateLimitStore();
    await one.hit("a", 1, HOUR);
    expect((await one.hit("a", 1, HOUR)).allowed).toBe(false);
    expect((await two.hit("a", 1, HOUR)).allowed).toBe(true);
  });
});

function provider(limiter?: RateLimitStore): AuthProvider {
  return {
    handler: vi.fn(async () => new Response("from provider")),
    getSession: vi.fn(async () => null),
    signIn: {
      magicLink: vi.fn(async () => ({ ok: true as const })),
      oauth: vi.fn(async () => ({ ok: true as const, redirect: "https://idp.example/authorize" })),
    },
    signOut: vi.fn(async () => {}),
    users: { add: vi.fn(), remove: vi.fn(), setRole: vi.fn(), list: vi.fn() },
    limiter,
  };
}

describe("createAuth spends budgets through provider.limiter", () => {
  beforeEach(() => resetRateLimits());

  const caller = { "x-forwarded-for": "198.51.100.7" };
  const asAction = <T>(fn: () => Promise<T>) => inServerAction(caller, fn).then((r) => r.result);

  it("routes magic-link, Google and handler budgets through it", async () => {
    const hit = vi.fn(async () => ({ allowed: true, retryAfterSeconds: 0 }));
    const auth = createAuth({ provider: provider({ hit }), rateLimitPerHour: 5 });

    await asAction(() => auth.requestMagicLink({ email: "pat@example.com" }));
    await asAction(() => auth.startGoogleSignIn("/"));
    await auth.handler(new Request("http://localhost/api/auth/get-session", { headers: caller }));

    expect(hit.mock.calls).toEqual([
      ["198.51.100.7:/api/auth/sign-in/magic-link", 5, HOUR],
      ["198.51.100.7:/api/auth/sign-in/magic-link", 5, HOUR],
      ["198.51.100.7:/api/auth/get-session", 5, HOUR],
    ]);
  });

  it("refuses when the store refuses, with the 429 envelope on the handler", async () => {
    const hit = vi.fn(async () => ({ allowed: false, retryAfterSeconds: 42 }));
    const p = provider({ hit });
    const auth = createAuth({ provider: p });

    expect(await asAction(() => auth.requestMagicLink({ email: "pat@example.com" }))).toEqual({
      ok: false,
      code: "rate_limited",
    });
    const res = await auth.handler(
      new Request("http://localhost/api/auth/get-session", { headers: caller }),
    );
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("42");
    expect(p.handler).not.toHaveBeenCalled();
  });

  it("never calls the store for an infinite budget", async () => {
    const hit = vi.fn(async () => ({ allowed: false, retryAfterSeconds: 1 }));
    const auth = createAuth({ provider: provider({ hit }), rateLimitPerHour: Infinity });

    await asAction(() => auth.requestMagicLink({ email: "pat@example.com" }));
    await auth.handler(new Request("http://localhost/api/auth/get-session"));
    expect(hit).not.toHaveBeenCalled();
  });

  it("falls back to one memory store per createAuth call", async () => {
    const first = createAuth({ provider: provider(), rateLimitPerHour: 1 });
    const second = createAuth({ provider: provider(), rateLimitPerHour: 1 });
    const req = () => new Request("http://localhost/api/auth/get-session", { headers: caller });

    expect((await first.handler(req())).status).toBe(200);
    expect((await first.handler(req())).status).toBe(429);
    expect((await second.handler(req())).status).toBe(200);
  });
});

describe("createAuth when the store fails", () => {
  const caller = { "x-forwarded-for": "198.51.100.8" };
  const asAction = <T>(fn: () => Promise<T>) => inServerAction(caller, fn).then((r) => r.result);
  const broken = (): RateLimitStore => ({
    hit: vi.fn(async () => {
      throw new Error('relation "rate_limit" does not exist');
    }),
  });

  it("refuses every sign-in with unavailable and logs that the rate_limit store failed", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const p = provider(broken());
      const auth = createAuth({ provider: p });

      expect(await asAction(() => auth.requestMagicLink({ email: "pat@example.com" }))).toEqual({
        ok: false,
        code: "unavailable",
      });
      expect(await asAction(() => auth.startGoogleSignIn("/"))).toEqual({
        ok: false,
        code: "unavailable",
      });
      expect(p.signIn.magicLink).not.toHaveBeenCalled();
      expect(p.signIn.oauth).not.toHaveBeenCalled();
      expect(error).toHaveBeenCalledTimes(2);
      expect(String(error.mock.calls[0]?.[0])).toContain("rate_limit");
    } finally {
      error.mockRestore();
    }
  });

  it("answers the handler with a 503 envelope, never reaching the provider", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const p = provider(broken());
      const res = await createAuth({ provider: p }).handler(
        new Request("http://localhost/api/auth/get-session", { headers: caller }),
      );

      expect(res.status).toBe(503);
      expect(await res.json()).toEqual({
        error: { code: "unavailable", message: expect.any(String) },
      });
      expect(p.handler).not.toHaveBeenCalled();
      expect(String(error.mock.calls[0]?.[0])).toContain("rate_limit");
    } finally {
      error.mockRestore();
    }
  });
});
