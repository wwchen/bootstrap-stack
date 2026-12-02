/**
 * Helpers for scheduled jobs that work for many people (ifttt syncs everyone's check-ins).
 *
 * **Alert on new failures only.** An uptime monitor that calls the job alerts when it answers 500.
 * If every failure answered 500, one person whose sync is broken would hold the monitor down for
 * good, and the next person to break would raise no alert. So a failure counts as *new* for its
 * first `ALERT_FOR_HOURS` (24h) and the job answers 500 only while someone's failure is new
 * (`cronRoute` does that when the job returns `alerting: true`). The person stays marked failing in
 * the app until fixed; the monitor recovers and is free to alert on the next streak.
 */

export const ALERT_FOR_HOURS = 24;

type Timestamp = string | Date;

export type RunOutcome = {
  ok: boolean;
  startedAt: Timestamp;
  /** When the failure streak this run belongs to began; carried from run to run. */
  failingSince?: Timestamp | null;
};

const ms = (t: Timestamp) => (typeof t === "string" ? Date.parse(t) : t.getTime());
const iso = (t: Timestamp) => (typeof t === "string" ? t : t.toISOString());

/**
 * When `run`'s failure streak began: the previous run's streak start when that one failed too,
 * otherwise `run` itself. Null for a successful run. `previous` is the person's last real (not
 * dry-run) run before this one.
 */
export function failingSince(
  run: { ok: boolean; startedAt: Timestamp },
  previous: RunOutcome | null | undefined,
): string | null {
  if (run.ok) return null;
  if (previous && !previous.ok) return iso(previous.failingSince ?? previous.startedAt);
  return iso(run.startedAt);
}

/** A failed run whose streak began less than `alertForHours` ago. */
export function isNewFailure(
  run: RunOutcome,
  now: number = Date.now(),
  alertForHours: number = ALERT_FOR_HOURS,
): boolean {
  if (run.ok) return false;
  return now - ms(run.failingSince ?? run.startedAt) < alertForHours * 3_600_000;
}

/**
 * `fn` over `items`, at most `limit` at a time, results in input order. A job that works for many
 * people shares one external quota (ifttt: one Google service account) and one function timeout,
 * so it neither runs them one by one nor all at once. A rejection rejects the whole call: `fn`
 * catches its own per-person failures.
 */
export async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  if (!Number.isInteger(limit) || limit < 1) throw new Error("mapLimit: limit must be at least 1");
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i] as T, i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}
