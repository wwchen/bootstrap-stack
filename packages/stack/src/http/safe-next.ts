/**
 * Where to send someone after signing in, from a `?next=` they could have been handed by anyone. Only a path on this site is kept; anything else becomes `fallback`, so a sign-in link can never be turned into a redirect to another origin.
 *
 * Kept: a string starting with a single `/`. Refused, as well as anything that is not a string:
 * - `//host` and `/\host`: browsers read both as protocol-relative URLs to another host;
 * - any backslash: the URL parser turns it into `/`;
 * - control characters: the URL parser strips tabs and newlines, so `/\t/host` becomes `//host`;
 * - `https:`, `javascript:` and every other scheme: they do not start with `/`.
 * - more than 2,048 characters, as given or once resolved: the path is kept with a sign-in in progress and written into the link a sign-in mail carries, and a request can ask for any length.
 * Then the path is resolved as a browser would, which removes dot segments (`.`, `..`, `%2e`): it must stay on the origin it is resolved against, and its resolved path must not itself start with `//` — `/..//host` and `/%2e//host` resolve to `//host`, which a router that writes the path back would follow off-site. What is returned is that resolved path, query and fragment, so a caller only ever passes on what was checked.
 */
const MAX_LENGTH = 2_048;

export function safeNext(raw: unknown, fallback = "/"): string {
  if (typeof raw !== "string" || raw.length > MAX_LENGTH) return fallback;
  if (!raw.startsWith("/") || raw.startsWith("//")) return fallback;
  // biome-ignore lint/suspicious/noControlCharactersInRegex: refusing control characters is the point.
  if (/[\\\u0000-\u001f\u007f]/.test(raw)) return fallback;

  const base = "http://same-site.invalid";
  let url: URL;
  try {
    url = new URL(raw, base);
  } catch {
    return fallback;
  }
  if (url.origin !== base || url.pathname.startsWith("//")) return fallback;
  const path = `${url.pathname}${url.search}${url.hash}`;
  // The parser percent-encodes what it is given, so the resolved path can be the longer one.
  return path.length > MAX_LENGTH ? fallback : path;
}
