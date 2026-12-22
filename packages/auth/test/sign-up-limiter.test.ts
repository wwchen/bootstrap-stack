import { fileURLToPath } from "node:url";
import { and, eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createLinkLimiter } from "../src/better-auth/sign-up.ts";
import { type AuthHarness, fixtureSignUpLimit, SECRET, startAuth } from "./helpers/auth.ts";
import { startTestDatabase, type TestDatabase } from "./helpers/database.ts";

const WINDOW_SECONDS = 900;
const DAY_MS = 86_400_000;
const START = new Date("2026-03-10T12:00:00.000Z");

let harness: AuthHarness;
let time: number;
const now = () => new Date(time);

function limiter(caps: { linksPerAddress?: number; linksPerDay?: number } = {}, secret = SECRET) {
  return createLinkLimiter({
    db: harness.database.db,
    table: fixtureSignUpLimit,
    secret,
    caps: { linksPerAddress: 3, linksPerDay: 50, ...caps },
    windowSeconds: WINDOW_SECONDS,
    now,
  });
}

const rows = () => harness.database.db.select().from(fixtureSignUpLimit);

async function dayCount(day: Date) {
  const [row] = await harness.database.db
    .select()
    .from(fixtureSignUpLimit)
    .where(and(eq(fixtureSignUpLimit.key, "day"), eq(fixtureSignUpLimit.windowStart, day)));
  return row?.count;
}

beforeAll(async () => {
  harness = await startAuth();
});
afterAll(async () => {
  await harness.stop();
});
beforeEach(async () => {
  time = START.getTime();
  await harness.database.db.delete(fixtureSignUpLimit);
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("createLinkLimiter", () => {
  it("admits up to linksPerAddress in a window, then no more", async () => {
    const l = limiter({ linksPerAddress: 2 });
    expect(await l.admit("a@example.com", false)).toBe(true);
    expect(await l.admit("a@example.com", false)).toBe(true);
    expect(await l.admit("a@example.com", false)).toBe(false);
    expect(await l.admit("a@example.com", true)).toBe(false);
    expect(await l.admit("b@example.com", false)).toBe(true);
  });

  it("admits again in the next window", async () => {
    const l = limiter({ linksPerAddress: 1 });
    expect(await l.admit("a@example.com", false)).toBe(true);
    expect(await l.admit("a@example.com", false)).toBe(false);
    time += WINDOW_SECONDS * 1000;
    expect(await l.admit("a@example.com", false)).toBe(true);
  });

  it("counts a member and a stranger the same on the day's row", async () => {
    const l = limiter();
    await l.admit("member@example.com", true);
    await l.admit("stranger@example.com", false);
    expect(await dayCount(new Date("2026-03-10T00:00:00.000Z"))).toBe(2);
  });

  it("holds back an address with no account past linksPerDay, and still admits a member", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const l = limiter({ linksPerDay: 2 });
    expect(await l.admit("a@example.com", false)).toBe(true);
    expect(await l.admit("b@example.com", false)).toBe(true);
    expect(await l.admit("c@example.com", false)).toBe(false);
    expect(await l.admit("member@example.com", true)).toBe(true);
  });

  it("does not count the day for a request its address's cap held back", async () => {
    const l = limiter({ linksPerAddress: 1 });
    await l.admit("a@example.com", false);
    await l.admit("a@example.com", false);
    await l.admit("a@example.com", true);
    expect(await dayCount(new Date("2026-03-10T00:00:00.000Z"))).toBe(1);
  });

  it("says paused once the day's count reaches the cap, and not before", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const l = limiter({ linksPerDay: 2 });
    expect(await l.paused()).toBe(false);
    await l.admit("a@example.com", false);
    expect(await l.paused()).toBe(false);
    await l.admit("b@example.com", false);
    expect(await l.paused()).toBe(true);
  });

  it("starts a new day at UTC midnight", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    time = new Date("2026-03-10T23:59:59.000Z").getTime();
    const l = limiter({ linksPerDay: 1 });
    expect(await l.admit("a@example.com", false)).toBe(true);
    expect(await l.paused()).toBe(true);
    expect(await l.admit("b@example.com", false)).toBe(false);
    time = new Date("2026-03-11T00:00:00.000Z").getTime();
    expect(await l.paused()).toBe(false);
    expect(await l.admit("b@example.com", false)).toBe(true);
  });

  it("warns once, on the request that reaches the day's cap", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const l = limiter({ linksPerDay: 2 });
    await l.admit("first@example.com", false);
    expect(warn).not.toHaveBeenCalled();
    await l.admit("second@example.com", false);
    expect(warn).toHaveBeenCalledTimes(1);
    await l.admit("third@example.com", false);
    await l.admit("member@example.com", true);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]).toEqual([
      "Sign-up: the day's cap of 2 sign-in links is reached; addresses with no account get no link until the next UTC day.",
    ]);
  });

  it("keeps no address in the table", async () => {
    const l = limiter();
    await l.admit("someone.private@example.com", false);
    const all = await rows();
    expect(all.length).toBe(2);
    for (const row of all) {
      expect(row.key).not.toContain("someone");
      expect(row.key).not.toContain("example.com");
    }
    const keys = all.map((row) => row.key);
    expect(keys).toContain("day");
    expect(keys.find((key) => key !== "day")).toMatch(/^address:[0-9a-f]{64}$/);
  });

  it("keys an address differently under another secret", async () => {
    await limiter({}, "first-secret-that-is-long-enough").admit("a@example.com", false);
    await limiter({}, "second-secret-that-is-long-enough").admit("a@example.com", false);
    const keys = (await rows()).map((row) => row.key).filter((key) => key !== "day");
    expect(keys.length).toBe(2);
    expect(new Set(keys).size).toBe(2);
  });

  it("deletes rows more than two days old on the day's first request, and keeps newer ones", async () => {
    const db = harness.database.db;
    const old = new Date("2026-03-07T23:45:00.000Z");
    const kept = new Date("2026-03-08T00:00:00.000Z");
    await db.insert(fixtureSignUpLimit).values([
      { key: "address:old", windowStart: old, count: 1 },
      { key: "day", windowStart: new Date("2026-03-07T00:00:00.000Z"), count: 9 },
      { key: "address:kept", windowStart: kept, count: 1 },
    ]);
    await limiter().admit("a@example.com", false);
    const keys = (await rows()).map((row) => row.key);
    expect(keys).not.toContain("address:old");
    expect(keys).toContain("address:kept");
    expect((await rows()).filter((row) => row.key === "day").length).toBe(1);
  });

  it("keeps a window still running when the window is longer than two days", async () => {
    const windowMs = 4 * DAY_MS;
    // The start of a window, at a UTC midnight; the window runs four days.
    time = Math.ceil(START.getTime() / windowMs) * windowMs;
    const l = createLinkLimiter({
      db: harness.database.db,
      table: fixtureSignUpLimit,
      secret: SECRET,
      caps: { linksPerAddress: 2, linksPerDay: 50 },
      windowSeconds: windowMs / 1000,
      now,
    });
    expect(await l.admit("a@example.com", false)).toBe(true);
    expect(await l.admit("a@example.com", false)).toBe(true);

    for (const day of [1, 2, 3]) {
      time += DAY_MS;
      // The day's first request, which prunes.
      expect(await l.admit(`day-${day}@example.com`, false)).toBe(true);
      expect(await l.admit("a@example.com", false)).toBe(false);
    }
  });

  it("logs a failed prune and still answers", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const l = limiter();
    const db = harness.database.db;
    const failing = vi.spyOn(db, "delete").mockImplementation(() => {
      throw new Error("prune failed");
    });
    expect(await l.admit("a@example.com", false)).toBe(true);
    expect(failing).toHaveBeenCalled();
    expect(error).toHaveBeenCalledTimes(1);
  });

  it("admits exactly the cap when requests arrive together", async () => {
    const l = limiter({ linksPerAddress: 3 });
    const answers = await Promise.all(
      Array.from({ length: 5 }, () => l.admit("a@example.com", false)),
    );
    expect(answers.filter(Boolean).length).toBe(3);
  });

  describe("without the table", () => {
    let bare: TestDatabase;
    beforeAll(async () => {
      bare = await startTestDatabase({
        migrationsFolder: fileURLToPath(new URL("./fixtures/user-table/drizzle", import.meta.url)),
      });
    });
    afterAll(async () => {
      await bare.stop();
    });

    it("throws when the count cannot be written", async () => {
      const l = createLinkLimiter({
        db: bare.db,
        table: fixtureSignUpLimit,
        secret: SECRET,
        caps: { linksPerAddress: 3, linksPerDay: 50 },
        windowSeconds: WINDOW_SECONDS,
        now,
      });
      await expect(l.admit("a@example.com", false)).rejects.toThrow();
    });
  });
});
