/**
 * Who the caller is, read from standard forwarded headers in this one place. No vendor-specific
 * header (Cloudflare's, Vercel's) is read: the proxy in front of the app is infrastructure, and
 * `X-Forwarded-For` already carries the value.
 *
 * The client is the first entry a trusted proxy did not add: with `hops` trusted proxies in front,
 * the Nth-from-last entry in `X-Forwarded-For`. Trusting the *first* entry instead is the classic
 * spoof — a caller can send any `X-Forwarded-For` they like, and only the entries the proxies
 * themselves appended can be believed. Hence counting from the right. Vercel terminates the chain
 * itself, so `hops` is 0 there.
 */
export function clientIp(headers: Headers, hops: number): string | null {
  const forwarded = headers.get("x-forwarded-for");
  if (forwarded !== null) {
    const entries = forwarded
      .split(",")
      .map((entry) => entry.trim())
      .filter((entry) => entry.length > 0);

    if (entries.length > 0) {
      // Clamped: a request that arrived with fewer hops than configured is not a reason to return
      // nothing, and the left-most entry is the best remaining guess.
      const index = Math.max(entries.length - 1 - hops, 0);
      return entries[index];
    }
  }

  // Standard, non-vendor fallback only.
  return headers.get("x-real-ip") ?? null;
}
