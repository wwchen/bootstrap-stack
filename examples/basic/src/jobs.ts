/**
 * Scheduled jobs, each served at `/api/cron/<name>` (see `src/app/api/cron/[job]/route.ts`). Schedule
 * each one in this app's `vercel.json` (`crons`: a `path` and a `schedule`); `copier update` never
 * rewrites that file. Vercel Hobby runs crons at most daily; a more frequent schedule comes from an
 * external monitor calling the route with the bearer secret.
 *
 * A job returns counts only: never row data, ids or messages, because the response is all the
 * caller sees and `CRON_SECRET` must not open anything else. A job that works for many people
 * returns `alerting: true` while someone's failure is new (`@wwchen/stack/jobs`), and the route
 * answers 500 so an uptime monitor alerts.
 */
export const jobs: Record<string, (req: Request) => Promise<Record<string, number | boolean>>> = {
  daily: async () => ({ processed: 0 }),
};
