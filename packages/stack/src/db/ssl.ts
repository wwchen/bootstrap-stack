/**
 * Neon's connection strings say `sslmode=require`. pg 8 already treats `prefer`, `require` and
 * `verify-ca` as `verify-full`, and says so on every new connection with a "SECURITY WARNING" that
 * v9 will weaken them; on Vercel that lands in the runtime logs at error level on every cold start.
 * Spelling out `verify-full` keeps exactly today's checking and silences the warning. Any other
 * mode, or no mode, is left as it is; so is a string that is not a URL.
 */
export function explicitSslMode(connectionString: string): string {
  let url: URL;
  try {
    url = new URL(connectionString);
  } catch {
    return connectionString;
  }
  const mode = url.searchParams.get("sslmode");
  if (mode !== "prefer" && mode !== "require" && mode !== "verify-ca") return connectionString;
  url.searchParams.set("sslmode", "verify-full");
  return url.toString();
}
