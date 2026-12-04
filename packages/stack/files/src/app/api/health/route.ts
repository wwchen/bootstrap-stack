// Owned by @wwchen/stack: `stack sync` writes this file. Liveness: always 200, `{ ok: true }` without touching the database. With `Authorization: Bearer $HEALTH_TOKEN` it also reports what each package's health check probes.

import { healthRoute } from "@wwchen/stack/next";
import { env } from "@/lib/env";
import { healthChecks } from "@/stack/health";

export const dynamic = "force-dynamic";

export const GET = healthRoute({ token: env.HEALTH_TOKEN, checks: healthChecks(env) });
