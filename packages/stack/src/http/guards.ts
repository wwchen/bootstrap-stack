import { timingSafeEqual } from "node:crypto";

/**
 * Request guards shared by the API wrapper, the cron route and the health route. Pure functions of
 * a `Request`: none reads the environment or the database.
 */

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/** A method that can change state: everything but GET, HEAD and OPTIONS. */
export function isMutation(request: Request): boolean {
  return !SAFE_METHODS.has(request.method.toUpperCase());
}

/** `application/json`, with or without parameters (`; charset=utf-8`). */
export function isJsonRequest(request: Request): boolean {
  const type = request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
  return type === "application/json";
}

/**
 * A request that carries no body: no `Content-Type`, and no `Content-Length` (or `0`) and no chunked
 * transfer. `fetch(url, { method: "DELETE" })` sends exactly that. A browser form always sends a
 * `Content-Type`, so a body-less request can never be a cross-site form post.
 */
export function hasNoBody(request: Request): boolean {
  if (request.headers.get("content-type") !== null) return false;
  if (request.headers.get("transfer-encoding") !== null) return false;
  const length = request.headers.get("content-length");
  return length === null || length.trim() === "0";
}

function hostOf(origin: string | null): string | null {
  if (origin === null) return null;
  try {
    return new URL(origin).host;
  } catch {
    return null; // `Origin: null` (sandboxed frames, redirects across origins) and garbage
  }
}

/** The host the caller addressed: behind a proxy that is `X-Forwarded-Host`, not the internal one. */
function servedHost(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  return forwarded || request.headers.get("host") || new URL(request.url).host;
}

/**
 * Whether a mutation came from this app's own pages. Browsers attach `Origin` to every cross-origin
 * and every non-GET request, so it is compared with the host the request was addressed to (the
 * host, not the scheme: a proxy that ends TLS makes the scheme the app sees untrue). Without
 * `Origin`, `Sec-Fetch-Site` decides. A request with neither is not from a browser page, and a
 * session cookie must not ride on it, so it is refused.
 */
export function isSameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (origin !== null) return hostOf(origin) === servedHost(request);
  return request.headers.get("sec-fetch-site") === "same-origin";
}

/**
 * Whether `Authorization` is `Bearer <secret>`. An unset or empty secret matches nothing, so
 * `Bearer undefined` is never accepted. The comparison is constant-time.
 */
export function bearerMatches(request: Request, secret: string | undefined): boolean {
  if (!secret) return false;
  const presented = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  // `timingSafeEqual` throws on unequal lengths, so compare those first.
  if (presented.length !== expected.length) return false;
  return timingSafeEqual(presented, expected);
}
