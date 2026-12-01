/**
 * Scheduled jobs, each served at `/api/cron/<name>` (see `src/app/api/cron/[job]/route.ts`) and
 * scheduled in `vercel.json`. Vercel Hobby runs crons at most daily; a more frequent schedule comes
 * from an external monitor calling the route with the bearer secret.
 *
 * A job returns counts only: never row data, ids or messages, because the response is all the
 * caller sees and `CRON_SECRET` must not open anything else.
 */
export const jobs: Record<string, (req: Request) => Promise<Record<string, number>>> = {
  daily: async () => ({ processed: 0 }),
};
