// Owned by @wwchen/stack: `copier update` rewrites this file. The jobs are the app's: `src/jobs.ts`.
//
// `GET /api/cron/<job>` with `Authorization: Bearer $CRON_SECRET`, from Vercel Cron (`vercel.json`)
// or an external monitor. With no CRON_SECRET set every call is refused. The secret triggers jobs
// and nothing else, and the answer is the job's counts.
import { apiError, cronRoute } from "@wwchen/stack/next";
import { jobs } from "@/jobs";
import { env } from "@/lib/env";

export const dynamic = "force-dynamic";

const routes = new Map(
  Object.entries(jobs).map(([name, run]) => [name, cronRoute(run, { secret: env.CRON_SECRET })]),
);

export async function GET(
  req: Request,
  ctx: { params: Promise<{ job: string }> },
): Promise<Response> {
  const route = routes.get((await ctx.params).job);
  // Job names are not secret (they are in vercel.json); an unknown one is simply not a route.
  if (!route) return apiError(404, "not_found", "Not found.");
  return route(req);
}
