import type { EnvSource } from "@wwchen/stack/env";
import { endpointOf, isLoopbackUrl } from "@wwchen/stack-db/target";
import { type AssumeConfig, environmentOf } from "./config.ts";

/** How signing in without mail is available: not at all, with no secret (`open`), or only with `PREVIEW_SIGN_IN_SECRET` (`secret`). */
export type WithoutMail = false | "open" | "secret";

/**
 * Whether the database is one a mail-free sign-in may touch: this machine's, or one that is known not to be production's. A remote database with no `PRODUCTION_DATABASE_HOST` to compare against cannot be told apart from production, so it is not safe.
 */
function databaseIsSafe(source: EnvSource): boolean {
  const url = source.DATABASE_URL;
  if (isLoopbackUrl(url)) return true;
  const production = source.PRODUCTION_DATABASE_HOST;
  if (!url || !production) return false;
  return endpointOf(url) !== endpointOf(production);
}

/**
 * How signing in without mail is available for this configuration and environment. Never in production; in preview and development as the settings say, and then only on a database that is not production's.
 */
export function withoutMailFor(config: AssumeConfig, source: EnvSource): WithoutMail {
  const environment = environmentOf(source);
  let mode: WithoutMail = false;
  if (environment === "preview") {
    const setting = config.signInWithoutMail.preview;
    if (setting === true) mode = "open";
    else if (setting === "secret" && source.PREVIEW_SIGN_IN_SECRET) mode = "secret";
  } else if (environment === "development") {
    if (config.signInWithoutMail.development) mode = "open";
  }
  return mode !== false && databaseIsSafe(source) ? mode : false;
}
