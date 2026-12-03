import { createDb } from "@wwchen/stack/db";
import { healthRoute } from "@wwchen/stack/next";
import { env } from "../../../lib/env.ts";

const { db: database } = createDb({ url: env.DATABASE_URL });

export const dynamic = "force-dynamic";

export const GET = healthRoute({
  db: database,
  migrationsFolder: "./migrations",
  token: env.HEALTH_TOKEN,
});
