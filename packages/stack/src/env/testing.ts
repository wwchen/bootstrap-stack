// The environment the test helpers (`@wwchen/stack/db/testing`) read and write, kept here so that
// src/env/ stays the one place in the package that touches `process.env`.

/** `TEST_DATABASE_URL`: a real Postgres server for test databases (a CI job's service); else PGlite. */
export function testDatabaseUrl(source: Record<string, string | undefined> = process.env) {
  const url = source.TEST_DATABASE_URL?.trim();
  return url ? url : undefined;
}

/**
 * Points DATABASE_URL at a closed port before anything loads `.env`: an env loader never overrides
 * a variable that is already set, so `.env`, which may name a real, remote database, cannot reach a
 * test. A test that needs a database starts its own.
 */
export function isolateTestEnv(target: Record<string, string | undefined> = process.env): void {
  target.DATABASE_URL = "postgres://unused:unused@127.0.0.1:1/unused";
  target.DATABASE_URL_UNPOOLED = "";
}
