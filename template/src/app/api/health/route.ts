// Owned by @wwchen/stack: `copier update` rewrites this file. Liveness: always 200, `{ ok: true }` without touching the database. With `Authorization: Bearer $HEALTH_TOKEN` it also reports the database and pending migrations.

import { healthRoute } from "@wwchen/stack/next";
import { databaseCheck } from "@wwchen/stack-db/health";
import { db } from "@/lib/db";
import { env } from "@/lib/env";

export const dynamic = "force-dynamic";

export const GET = healthRoute({ token: env.HEALTH_TOKEN, checks: [databaseCheck(db)] });
