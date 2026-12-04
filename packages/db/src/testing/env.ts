// The environment the test helpers read, in a module of its own: the one place in this package that touches `process.env`.

/** `TEST_DATABASE_URL`: a real Postgres server for test databases (a CI job's service); else PGlite. */
export function testDatabaseUrl(source: Record<string, string | undefined> = process.env) {
  const url = source.TEST_DATABASE_URL?.trim();
  return url ? url : undefined;
}
