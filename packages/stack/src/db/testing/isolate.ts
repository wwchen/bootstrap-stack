// A side-effect module for a Vitest `setupFiles` entry. Import nothing here: it must run before
// anything that loads `.env`, and an env loader never overrides a variable that is already set, so
// `.env` — which may point at a real, remote database — cannot reach a test. A test that needs a
// database starts its own (`startTestDatabase`).
//
// This is the one place outside `src/env/` allowed to write `process.env`.
process.env.DATABASE_URL = "postgres://unused:unused@127.0.0.1:1/unused";
process.env.DATABASE_URL_UNPOOLED = "";
