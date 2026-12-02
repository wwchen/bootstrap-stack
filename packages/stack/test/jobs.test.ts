import { describe, expect, it } from "vitest";
import { ALERT_FOR_HOURS, failingSince, isNewFailure, mapLimit } from "../src/jobs/index.ts";

/** Multi-person jobs: alert only on new failures, and bounded concurrency. */

const HOUR = 3_600_000;
const T0 = "2026-12-02T00:00:00.000Z";
const at = (hours: number) => new Date(Date.parse(T0) + hours * HOUR).toISOString();

describe("failingSince", () => {
  it("is null for a successful run", () => {
    expect(failingSince({ ok: true, startedAt: T0 }, { ok: false, startedAt: T0 })).toBeNull();
  });

  it("starts a streak at the run itself after a success or with no history", () => {
    expect(failingSince({ ok: false, startedAt: at(1) }, { ok: true, startedAt: T0 })).toBe(at(1));
    expect(failingSince({ ok: false, startedAt: at(1) }, undefined)).toBe(at(1));
    expect(failingSince({ ok: false, startedAt: at(1) }, null)).toBe(at(1));
  });

  it("carries the streak's start across consecutive failures", () => {
    const first = { ok: false, startedAt: at(0), failingSince: at(0) };
    expect(failingSince({ ok: false, startedAt: at(5) }, first)).toBe(at(0));
    // An older run recorded before streaks were tracked: its own start is the streak's.
    expect(failingSince({ ok: false, startedAt: at(5) }, { ok: false, startedAt: at(2) })).toBe(
      at(2),
    );
  });

  it("accepts Date timestamps and answers an ISO string", () => {
    expect(failingSince({ ok: false, startedAt: new Date(T0) }, undefined)).toBe(T0);
  });
});

describe("isNewFailure", () => {
  it("counts a failure as new for its first 24 hours only", () => {
    expect(ALERT_FOR_HOURS).toBe(24);
    const run = { ok: false, startedAt: at(30), failingSince: at(0) };
    expect(isNewFailure(run, Date.parse(at(23.99)))).toBe(true);
    expect(isNewFailure(run, Date.parse(at(24)))).toBe(false);
  });

  it("uses the run's own start when it has no streak start", () => {
    expect(isNewFailure({ ok: false, startedAt: at(0) }, Date.parse(at(1)))).toBe(true);
  });

  it("never alerts on a success", () => {
    expect(isNewFailure({ ok: true, startedAt: at(0) }, Date.parse(at(0)))).toBe(false);
  });

  it("takes another window", () => {
    expect(isNewFailure({ ok: false, startedAt: at(0) }, Date.parse(at(2)), 1)).toBe(false);
  });
});

describe("mapLimit", () => {
  it("keeps input order and never runs more than `limit` at once", async () => {
    let running = 0;
    let peak = 0;
    const out = await mapLimit([30, 10, 20, 5, 15], 2, async (delay, i) => {
      running += 1;
      peak = Math.max(peak, running);
      await new Promise((r) => setTimeout(r, delay));
      running -= 1;
      return `${i}:${delay}`;
    });
    expect(out).toEqual(["0:30", "1:10", "2:20", "3:5", "4:15"]);
    expect(peak).toBe(2);
  });

  it("handles no items", async () => {
    expect(await mapLimit([], 3, async () => 1)).toEqual([]);
  });

  it("refuses a limit below 1", async () => {
    await expect(mapLimit([1], 0, async (x) => x)).rejects.toThrow(/at least 1/);
  });
});
