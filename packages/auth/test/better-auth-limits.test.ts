import { createHmac } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createMailer } from "@wwchen/stack-notify";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authTables, betterAuthProvider } from "../src/better-auth/index.ts";
import { databaseRateLimitStore } from "../src/better-auth/limits.ts";
import { createAuth } from "../src/index.ts";
import { type AuthHarness, BASE_URL, fixtureTables, SECRET, startAuth } from "./helpers/auth.ts";
import { startTestDatabase, type TestDatabase } from "./helpers/database.ts";
import { inServerAction } from "./helpers/server-action.ts";

/**
 * Sign-in budgets counted in the `rate_limit` table, so a limit holds across serverless instances. The key is an HMAC of the bucket, so the table holds no address or email.
 */

const HOUR = 60 * 60 * 1000;
const rateLimit = fixtureTables.rateLimit as NonNullable<typeof fixtureTables.rateLimit>;
const keyOf = (bucket: string) => createHmac("sha256", SECRET).update(bucket).digest("hex");

let h: AuthHarness;

beforeAll(async () => {
  h = await startAuth();
});

afterAll(async () => {
  await h.stop();
});

let bucketCounter = 0;
/** A bucket no other test uses, so counts never leak between tests. */
const freshBucket = () => `203.0.113.${++bucketCounter}:/api/auth/sign-in/magic-link`;

const countOf = async (bucket: string) => {
  const rows = await h.database.db
    .select({ count: rateLimit.count })
    .from(rateLimit)
    .where(eq(rateLimit.key, keyOf(bucket)));
  return rows[0]?.count;
};

describe("databaseRateLimitStore", () => {
  it("allows `limit` hits, then refuses with a retry-after inside the window", async () => {
    const store = databaseRateLimitStore(h.database.db, rateLimit, SECRET);
    const bucket = freshBucket();

    for (let i = 0; i < 3; i++) {
      expect(await store.hit(bucket, 3, HOUR)).toEqual({ allowed: true, retryAfterSeconds: 0 });
    }
    const refused = await store.hit(bucket, 3, HOUR);
    expect(refused.allowed).toBe(false);
    expect(refused.retryAfterSeconds).toBeGreaterThanOrEqual(1);
    expect(refused.retryAfterSeconds).toBeLessThanOrEqual(3600);
  });

  it("stores an HMAC of the bucket, never the address or email in it", async () => {
    const store = databaseRateLimitStore(h.database.db, rateLimit, SECRET);
    const bucket = "198.51.100.42:pat@example.com";

    await store.hit(bucket, 5, HOUR);

    const keys = (await h.database.db.select({ key: rateLimit.key }).from(rateLimit)).map(
      (row) => row.key,
    );
    expect(keys).toContain(keyOf(bucket));
    for (const key of keys) {
      expect(key).toMatch(/^[0-9a-f]{64}$/);
      expect(key).not.toContain("198.51.100.42");
      expect(key).not.toContain("@");
    }
  });

  it("counts ten concurrent hits on one bucket as ten", async () => {
    const store = databaseRateLimitStore(h.database.db, rateLimit, SECRET);
    const bucket = freshBucket();

    const results = await Promise.all(
      Array.from({ length: 10 }, () => store.hit(bucket, 100, HOUR)),
    );

    expect(results.every((r) => r.allowed)).toBe(true);
    expect(await countOf(bucket)).toBe(10);
  });

  it("starts a new window at 1 once the old one has passed", async () => {
    const store = databaseRateLimitStore(h.database.db, rateLimit, SECRET);
    const bucket = freshBucket();
    await store.hit(bucket, 2, HOUR);
    await store.hit(bucket, 2, HOUR);
    expect((await store.hit(bucket, 2, HOUR)).allowed).toBe(false);

    await h.database.db
      .update(rateLimit)
      .set({ windowStart: sql`now() - interval '1 hour'` })
      .where(eq(rateLimit.key, keyOf(bucket)));

    expect(await store.hit(bucket, 2, HOUR)).toEqual({ allowed: true, retryAfterSeconds: 0 });
    expect(await countOf(bucket)).toBe(1);
  });

  it("deletes expired rows as it writes, at most once a minute per store", async () => {
    const store = databaseRateLimitStore(h.database.db, rateLimit, SECRET);
    const expired = (key: string) =>
      h.database.db
        .insert(rateLimit)
        .values({ key, count: 4, windowStart: sql`now() - interval '2 hours'` });
    const exists = async (key: string) =>
      (await h.database.db.select().from(rateLimit).where(eq(rateLimit.key, key))).length === 1;

    await expired("expired-first");
    await store.hit(freshBucket(), 5, HOUR);
    expect(await exists("expired-first")).toBe(false);

    await expired("expired-second");
    await store.hit(freshBucket(), 5, HOUR);
    expect(await exists("expired-second")).toBe(true);
  });

  it("answers a counted hit even when the sweep fails, and logs the sweep", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const db = h.database.db;
      // The upsert reaches the database; the sweep's DELETE fails as a dropped connection would.
      const failingSweep = new Proxy(db, {
        get: (target, prop, receiver) =>
          prop === "delete"
            ? () => ({ where: () => Promise.reject(new Error("Connection terminated")) })
            : Reflect.get(target, prop, receiver),
      });
      const store = databaseRateLimitStore(failingSweep, rateLimit, SECRET);
      const bucket = freshBucket();

      expect(await store.hit(bucket, 5, HOUR)).toEqual({ allowed: true, retryAfterSeconds: 0 });
      expect(await countOf(bucket)).toBe(1);
      expect(error).toHaveBeenCalledTimes(1);
      expect(String(error.mock.calls[0]?.[0])).toContain("rate_limit sweep failed");
    } finally {
      error.mockRestore();
    }
  });
});

describe("betterAuthProvider's limiter", () => {
  const asAction = <T>(fn: () => Promise<T>, ip: string) =>
    inServerAction({ "x-forwarded-for": ip }, fn).then((r) => r.result);

  it("counts createAuth's budgets in the rate_limit table when tables.rateLimit is given", async () => {
    const provider = h.build();
    expect(provider.limiter).toBeDefined();
    const auth = createAuth({ provider, rateLimitPerHour: 2 });
    const ip = "203.0.113.200";
    const request = () =>
      asAction(() => auth.requestMagicLink({ email: "nobody@example.com" }), ip);

    expect(await request()).toEqual({ ok: true });
    // A second app instance: its own createAuth, the same table.
    const other = createAuth({ provider: h.build(), rateLimitPerHour: 2 });
    expect(
      await asAction(() => other.requestMagicLink({ email: "nobody@example.com" }), ip),
    ).toEqual({ ok: true });
    expect(await request()).toEqual({ ok: false, code: "rate_limited" });
    expect(await countOf(`${ip}:/api/auth/sign-in/magic-link`)).toBe(3);
  });

  it("without tables.rateLimit, warns once and leaves createAuth on its memory store", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const { rateLimit: _omitted, ...fourTables } = fixtureTables;
      const first = h.build({ tables: fourTables });
      const second = h.build({ tables: fourTables });

      expect(first.limiter).toBeUndefined();
      expect(second.limiter).toBeUndefined();
      expect(warn.mock.calls).toEqual([
        ["[auth] tables.rateLimit missing: sign-in limits are per instance"],
      ]);

      const ip = "203.0.113.201";
      const auth = createAuth({ provider: first, rateLimitPerHour: 1 });
      const request = () =>
        asAction(() => auth.requestMagicLink({ email: "nobody@example.com" }), ip);
      expect(await request()).toEqual({ ok: true });
      expect(await request()).toEqual({ ok: false, code: "rate_limited" });
      expect(await countOf(`${ip}:/api/auth/sign-in/magic-link`)).toBeUndefined();
    } finally {
      warn.mockRestore();
    }
  });
});

describe("a rate_limit table passed but never migrated", () => {
  let database: TestDatabase;
  let sinkDir: string;

  beforeAll(async () => {
    // The user-table fixture's migrations predate the table.
    database = await startTestDatabase({
      migrationsFolder: fileURLToPath(new URL("./fixtures/user-table/drizzle", import.meta.url)),
    });
    sinkDir = mkdtempSync(join(tmpdir(), "stack-auth-limits-"));
  });

  afterAll(async () => {
    rmSync(sinkDir, { recursive: true, force: true });
    await database.stop();
  });

  it("refuses sign-in as unavailable, never letting it through, and logs rate_limit", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const provider = betterAuthProvider({
        db: database.db,
        tables: authTables({ userTable: "user" }),
        baseURL: BASE_URL,
        secret: SECRET,
        mailer: createMailer({ mode: "sink", sinkPath: join(sinkDir, "links.log") }),
        rateLimit: false,
      });
      const auth = createAuth({ provider });
      const ip = "203.0.113.202";

      expect(
        await inServerAction({ "x-forwarded-for": ip }, () =>
          auth.requestMagicLink({ email: "nobody@example.com" }),
        ).then((r) => r.result),
      ).toEqual({ ok: false, code: "unavailable" });
      expect(error).toHaveBeenCalled();
      expect(String(error.mock.calls[0]?.[0])).toContain("rate_limit");

      const res = await auth.handler(
        new Request(`${BASE_URL}/api/auth/get-session`, { headers: { "x-forwarded-for": ip } }),
      );
      expect(res.status).toBe(503);
      expect(await res.json()).toMatchObject({ error: { code: "unavailable" } });
    } finally {
      error.mockRestore();
    }
  });
});
