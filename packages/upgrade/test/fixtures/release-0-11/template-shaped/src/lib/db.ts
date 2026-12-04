// Imported by the CLI with Node's type stripping: relative `.ts` imports only.
import { assertDevDatabase, createDb, isLoopbackUrl } from "@wwchen/stack/db";
import * as schema from "../db/schema.ts";
import { env } from "./env.ts";

// Local tooling refuses production's database unless a command opts in on purpose.
assertDevDatabase(env.DATABASE_URL, {
  nodeEnv: env.NODE_ENV,
  allowRemote: env.ALLOW_REMOTE_DATABASE,
  envFile: env.ENV_FILE,
  productionHost: env.PRODUCTION_DATABASE_HOST,
});

/** The app's one database client, on the pooled URL. Loopback outside production is PGlite. */
export const { db } = createDb({
  url: env.DATABASE_URL,
  schema,
  pglite: env.NODE_ENV !== "production" && isLoopbackUrl(env.DATABASE_URL),
});
