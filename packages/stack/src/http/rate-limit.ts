import { clientIp } from "./client-ip.ts";

/**
 * How often a caller may knock: a fixed hourly budget per client address per path.
 *
 * This is the stack's own limiter, independent of Better Auth's internal one, because sign-in runs
 * in-process from server actions that no route limit sees. The app sets the budget; an infinite
 * budget turns the limiter off and allocates nothing (development and tests then need no store).
 */

const WINDOW_MS = 60 * 60 * 1000;

type Bucket = { count: number; resetAt: number };

/**
 * Created lazily, so a process that never limits never allocates it.
 *
 * An in-process counter is correct for exactly **one** app instance: each serverless instance
 * counts separately. That is tolerable for invite-only sign-in; scaling out for real means moving
 * this to a shared store.
 */
let buckets: Map<string, Bucket> | null = null;

/**
 * Past this many buckets, a new one first sweeps out every expired bucket. A caller can invent
 * paths (every `/api/auth/<anything>` is counted), so the store must not only grow; a live bucket
 * is never swept, so sweeping cannot hand anyone a fresh budget.
 */
export const RATE_LIMIT_SWEEP_AT = 10_000;

/**
 * A sweep walks the whole store, and past the cap with every bucket live it frees nothing, so the
 * next request would walk it again: at most one sweep per interval keeps that off every request.
 */
export const RATE_LIMIT_SWEEP_INTERVAL_MS = 60 * 1000;

let lastSweep = Number.NEGATIVE_INFINITY;

function sweepExpired(store: Map<string, Bucket>, now: number): void {
  if (now - lastSweep < RATE_LIMIT_SWEEP_INTERVAL_MS) return;
  lastSweep = now;
  for (const [key, bucket] of store) if (now >= bucket.resetAt) store.delete(key);
}

export function rateLimitStoreSize(): number {
  return buckets?.size ?? 0;
}

/** Test-only reset, so one case's bucket cannot decide the next one's outcome. */
export function resetRateLimits(): void {
  buckets = null;
  lastSweep = Number.NEGATIVE_INFINITY;
}

export type RateLimitInput = {
  /** What is being limited, e.g. `/api/auth/sign-in/magic-link`. Each path has its own budget. */
  path: string;
  /** The request's headers, for the client address. */
  headers: Headers;
  /** Requests allowed per caller per path per hour. `Infinity` never limits. */
  limit: number;
  /** Proxies in front of the app that append to `X-Forwarded-For`. */
  trustedProxyHops: number;
  now?: number;
};

/**
 * Answers a **429 with `Retry-After`** when this caller has used up `limit` on `path` within the
 * hour, and null — meaning "carry on" — every other time.
 *
 * Returning a Response rather than throwing keeps the decision at the edge: the caller writes
 * `const limited = rateLimit(...); if (limited) return limited;`. The body is the
 * `{ error: { code, message } }` envelope every API error uses.
 */
export function rateLimit(input: RateLimitInput): Response | null {
  if (!Number.isFinite(input.limit)) return null;

  const caller = clientIp(input.headers, input.trustedProxyHops) ?? "unknown";
  const now = input.now ?? Date.now();

  buckets ??= new Map<string, Bucket>();

  /**
   * **One bucket per caller PER PATH, not per caller for the whole auth surface.** Following a
   * magic link is a GET under the same prefix as asking for one; a shared bucket would let
   * requesting ten links and clicking them lock the caller out for an hour.
   */
  const key = `${caller}:${input.path}`;
  const bucket = buckets.get(key);

  if (bucket === undefined || now >= bucket.resetAt) {
    if (bucket === undefined && buckets.size >= RATE_LIMIT_SWEEP_AT) sweepExpired(buckets, now);
    buckets.set(key, { count: 1, resetAt: now + WINDOW_MS });
    return null;
  }

  if (bucket.count < input.limit) {
    bucket.count += 1;
    return null;
  }

  const retryAfterSeconds = Math.max(Math.ceil((bucket.resetAt - now) / 1000), 1);
  return Response.json(
    { error: { code: "rate_limited", message: "Too many sign-in attempts. Try again later." } },
    { status: 429, headers: { "retry-after": String(retryAfterSeconds) } },
  );
}
