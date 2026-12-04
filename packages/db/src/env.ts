// Loaded by the app's `env.ts`, so it imports nothing but zod: never `pg` or the database client.
import { z } from "zod";

/** The database's variables, an env fragment for `defineEnv({ fragments })`. */
export const dbEnv = {
  name: "dbEnv",
  schema: {
    DATABASE_URL: z.string().min(1),
    DATABASE_URL_UNPOOLED: z.string().optional(),
    // Production's database host, so local tooling can refuse it.
    PRODUCTION_DATABASE_HOST: z.string().optional(),
    // Opt-ins for local tooling that deliberately points at a remote database (read by the app's `src/lib/db.ts` and `drizzle.config.ts`).
    ALLOW_REMOTE_DATABASE: z.string().optional(),
    ENV_FILE: z.string().optional(),
  },
  productionRequired: ["DATABASE_URL"],
  // A closed-port URL and a blank direct URL, so a suite never reaches a real database: Vitest sets `test.env` before anything loads `.env`, and an env loader never overrides a variable that is already set. A test that needs a database starts its own.
  testValues: {
    DATABASE_URL: "postgres://unused:unused@127.0.0.1:1/unused",
    DATABASE_URL_UNPOOLED: "",
  },
  // Stands in for a connection string during a build, which never opens a connection.
  buildPlaceholders: { DATABASE_URL: "postgres://unused:unused@127.0.0.1:1/unused" },
} as const;
