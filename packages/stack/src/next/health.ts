import { bearerMatches } from "../http/guards.ts";
import type { HealthCheck } from "../stack/contracts.ts";

/**
 * Liveness, deliberately not readiness. The status is ALWAYS 200 while the process can answer: a failing dependency must not make an uptime check report a healthy web process as down.
 *
 * Without the token the answer is `{ ok: true }` and no check runs, so an anonymous caller cannot make the app touch what the checks probe. With `Authorization: Bearer $HEALTH_TOKEN` each check runs in turn and its fields join the answer in order; a check that throws reports `{ [name]: "unknown" }`. `HEALTH_TOKEN` is its own secret, never `CRON_SECRET`.
 *
 * `export const GET = healthRoute({ token: env.HEALTH_TOKEN, checks: [databaseCheck(db)] })`, with `dynamic = "force-dynamic"`.
 */
export function healthRoute(opts: {
  token?: string;
  checks?: HealthCheck[];
}): (req: Request) => Promise<Response> {
  const checks = opts.checks ?? [];
  // No-store: a cached liveness answer is not a liveness answer.
  const headers = { "cache-control": "no-store" };

  return async (req) => {
    if (!bearerMatches(req, opts.token)) return Response.json({ ok: true }, { headers });

    let body: Record<string, string | boolean> = { ok: true };
    for (const probe of checks) {
      let fields: Record<string, string>;
      try {
        fields = await probe.check();
      } catch (error) {
        console.error(`[health] ${probe.name} check failed`, error);
        fields = { [probe.name]: "unknown" };
      }
      body = { ...body, ...fields };
    }
    return Response.json(body, { headers });
  };
}
