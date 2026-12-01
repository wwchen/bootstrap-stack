import { beforeEach, describe, expect, it } from "vitest";
import { clientIp } from "../src/http/client-ip.ts";
import { rateLimit, rateLimitStoreSize, resetRateLimits } from "../src/http/rate-limit.ts";

const xff = (value: string) => new Headers({ "x-forwarded-for": value });

describe("clientIp", () => {
  it("takes the last X-Forwarded-For entry when no proxy is trusted", () => {
    expect(clientIp(xff("1.1.1.1, 2.2.2.2, 3.3.3.3"), 0)).toBe("3.3.3.3");
  });

  it("takes the Nth-from-last entry with N trusted hops, never the spoofable first", () => {
    expect(clientIp(xff("6.6.6.6, 1.1.1.1, 2.2.2.2, 3.3.3.3"), 1)).toBe("2.2.2.2");
    expect(clientIp(xff("6.6.6.6, 1.1.1.1, 2.2.2.2, 3.3.3.3"), 2)).toBe("1.1.1.1");
  });

  it("clamps to the left-most entry when fewer hops arrived than are trusted", () => {
    expect(clientIp(xff("1.1.1.1, 2.2.2.2"), 5)).toBe("1.1.1.1");
  });

  it("ignores blank entries", () => {
    expect(clientIp(xff(" 1.1.1.1 , , 2.2.2.2 ,"), 0)).toBe("2.2.2.2");
  });

  it("falls back to X-Real-IP, then to null", () => {
    expect(clientIp(new Headers({ "x-real-ip": "4.4.4.4" }), 0)).toBe("4.4.4.4");
    expect(clientIp(xff(" , "), 0)).toBeNull();
    expect(clientIp(new Headers(), 0)).toBeNull();
  });
});

describe("rateLimit", () => {
  const PATH = "/api/auth/sign-in/magic-link";
  const limit = (ip: string, now: number, extra: { path?: string; limit?: number } = {}) =>
    rateLimit({
      path: extra.path ?? PATH,
      headers: xff(ip),
      limit: extra.limit ?? 2,
      trustedProxyHops: 0,
      now,
    });

  beforeEach(() => {
    resetRateLimits();
  });

  it("answers null within the budget and 429 with Retry-After past it", async () => {
    expect(limit("1.1.1.1", 0)).toBeNull();
    expect(limit("1.1.1.1", 1_000)).toBeNull();

    const refused = limit("1.1.1.1", 2_000);
    expect(refused?.status).toBe(429);
    expect(refused?.headers.get("retry-after")).toBe(String(3600 - 2));
    expect(await refused?.json()).toEqual({
      error: { code: "rate_limited", message: "Too many sign-in attempts. Try again later." },
    });
  });

  it("counts each caller and each path apart", () => {
    limit("1.1.1.1", 0);
    limit("1.1.1.1", 0);
    expect(limit("1.1.1.1", 0)).not.toBeNull();
    expect(limit("2.2.2.2", 0)).toBeNull();
    expect(limit("1.1.1.1", 0, { path: "/api/auth/magic-link/verify" })).toBeNull();
  });

  it("opens a fresh window after an hour", () => {
    limit("1.1.1.1", 0);
    limit("1.1.1.1", 0);
    expect(limit("1.1.1.1", 3_599_999)).not.toBeNull();
    expect(limit("1.1.1.1", 3_600_000)).toBeNull();
  });

  it("puts callers with no address in one shared bucket", () => {
    const anonymous = () =>
      rateLimit({ path: PATH, headers: new Headers(), limit: 1, trustedProxyHops: 0, now: 0 });
    expect(anonymous()).toBeNull();
    expect(anonymous()).not.toBeNull();
  });

  it("never limits, and keeps no store, when the budget is infinite", () => {
    for (let i = 0; i < 5; i++) {
      expect(limit("1.1.1.1", 0, { limit: Number.POSITIVE_INFINITY })).toBeNull();
    }
    expect(rateLimitStoreSize()).toBe(0);
  });
});
