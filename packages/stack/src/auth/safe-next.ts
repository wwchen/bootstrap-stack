/**
 * Where to send someone after signing in, from a `?next=` they could have been handed by anyone.
 * Only a path on this site is kept; anything else becomes `fallback`, so a sign-in link can never
 * be turned into a redirect to another origin.
 *
 * Kept: a string starting with a single `/`. Refused, as well as anything that is not a string:
 * - `//host` and `/\host`: browsers read both as protocol-relative URLs to another host;
 * - any backslash: the URL parser turns it into `/`;
 * - control characters: the URL parser strips tabs and newlines, so `/\t/host` becomes `//host`;
 * - `https:`, `javascript:` and every other scheme: they do not start with `/`.
 * Finally the path must resolve to the origin it is resolved against.
 */
export function safeNext(raw: unknown, fallback = "/"): string {
  if (typeof raw !== "string") return fallback;
  if (!raw.startsWith("/") || raw.startsWith("//")) return fallback;
  // biome-ignore lint/suspicious/noControlCharactersInRegex: refusing control characters is the point.
  if (/[\\\u0000-\u001f\u007f]/.test(raw)) return fallback;

  const base = "http://same-site.invalid";
  try {
    if (new URL(raw, base).origin !== base) return fallback;
  } catch {
    return fallback;
  }
  return raw;
}
