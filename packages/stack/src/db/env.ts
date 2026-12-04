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
  },
  productionRequired: ["DATABASE_URL"],
  // Stands in for a connection string during a build, which never opens a connection.
  buildPlaceholders: { DATABASE_URL: "postgres://unused:unused@127.0.0.1:1/unused" },
} as const;
