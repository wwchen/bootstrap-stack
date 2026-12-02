import { bearerMatches } from "../http/guards.ts";
import { apiError } from "./api.ts";

/**
 * A scheduled job's route, called by Vercel Cron with `Authorization: Bearer $CRON_SECRET`.
 * `CRON_SECRET` triggers scheduled jobs and nothing else: with none configured every request is
 * refused (an empty bearer is not accepted), and the response is whatever `fn` returned, which
 * must be counts. No row data, no ids, no messages.
 *
 * `export const GET = cronRoute(tick, { secret: env.CRON_SECRET })`.
 */
export function cronRoute(
  fn: (req: Request) => Promise<unknown>,
  opts: { secret: string | undefined },
): (req: Request) => Promise<Response> {
  return async (req) => {
    if (!bearerMatches(req, opts.secret)) {
      // A refused call writes nothing anywhere, so without this line a missing or wrong secret
      // looks exactly like a cron that never fired. Never logs what was presented.
      console.warn(
        JSON.stringify({
          level: "warn",
          msg: "cron refused",
          reason: opts.secret ? "bad secret" : "CRON_SECRET not set",
        }),
      );
      return apiError(401, "unauthenticated", "Invalid cron credentials.");
    }

    try {
      const counts = await fn(req);
      return Response.json(counts ?? {}, { headers: { "cache-control": "no-store" } });
    } catch (error) {
      // A short-lived function can be frozen before a logger drains, so this is the one line.
      console.error("[cron] job failed", error);
      return apiError(500, "internal_error", "Something went wrong.");
    }
  };
}
