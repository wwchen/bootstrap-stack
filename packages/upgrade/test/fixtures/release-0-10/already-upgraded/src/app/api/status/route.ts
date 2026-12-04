import { healthRoute } from "@wwchen/stack/next";
import { createDb, databaseCheck } from "@wwchen/stack-db";
import { env } from "../../../lib/env.ts";

const { db: database } = createDb({ url: env.DATABASE_URL });

export const dynamic = "force-dynamic";

export const GET = healthRoute({
  token: env.HEALTH_TOKEN,
  checks: [databaseCheck(database, { migrationsFolder: "./migrations" })],
});
