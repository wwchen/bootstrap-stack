/**
 * What a sign-in budget is spent through. `hit` counts one request against `bucket` and says whether it fits in `limit` per `windowMs`; when it does not, `retryAfterSeconds` (at least 1) is how long until the window ends.
 */
export type RateLimitStore = {
  hit(
    bucket: string,
    limit: number,
    windowMs: number,
  ): Promise<{ allowed: boolean; retryAfterSeconds: number }>;
};

/**
 * Past this many buckets, a new one first sweeps out every expired bucket. A caller can invent paths (every `/api/auth/<anything>` is counted), so the store must not only grow; a live bucket is never swept, so sweeping cannot hand anyone a fresh budget.
 */
export const RATE_LIMIT_SWEEP_AT = 10_000;

/**
 * A sweep walks the whole store, and past the cap with every bucket live it frees nothing, so the next request would walk it again: at most one sweep per interval keeps that off every request.
 */
export const RATE_LIMIT_SWEEP_INTERVAL_MS = 60 * 1000;

export type Bucket = { count: number; resetAt: number };

/** Counts one hit in `buckets`; the one rule behind the exported `rateLimit()` and the memory store. */
export function spend(
  buckets: Map<string, Bucket>,
  key: string,
  limit: number,
  windowMs: number,
  now: number,
  sweep: (now: number) => void,
): { allowed: boolean; retryAfterSeconds: number } {
  const bucket = buckets.get(key);

  if (bucket === undefined || now >= bucket.resetAt) {
    if (bucket === undefined && buckets.size >= RATE_LIMIT_SWEEP_AT) sweep(now);
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return { allowed: true, retryAfterSeconds: 0 };
  }

  if (bucket.count < limit) {
    bucket.count += 1;
    return { allowed: true, retryAfterSeconds: 0 };
  }

  return {
    allowed: false,
    retryAfterSeconds: Math.max(Math.ceil((bucket.resetAt - now) / 1000), 1),
  };
}

/** An in-process store with its own buckets: correct for exactly one app instance, each serverless instance counts separately. */
export function memoryRateLimitStore(options: { now?: () => number } = {}): RateLimitStore {
  const buckets = new Map<string, Bucket>();
  let lastSweep = Number.NEGATIVE_INFINITY;
  const clock = options.now ?? Date.now;

  function sweep(now: number): void {
    if (now - lastSweep < RATE_LIMIT_SWEEP_INTERVAL_MS) return;
    lastSweep = now;
    for (const [key, bucket] of buckets) if (now >= bucket.resetAt) buckets.delete(key);
  }

  return {
    async hit(bucket, limit, windowMs) {
      return spend(buckets, bucket, limit, windowMs, clock(), sweep);
    },
  };
}

/** The 429 every limited route answers: the `{ error: { code, message } }` envelope with `Retry-After`. */
export function rateLimitedResponse(retryAfterSeconds: number): Response {
  return Response.json(
    { error: { code: "rate_limited", message: "Too many sign-in attempts. Try again later." } },
    { status: 429, headers: { "retry-after": String(retryAfterSeconds) } },
  );
}
