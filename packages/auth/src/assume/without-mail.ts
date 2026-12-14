import type { EnvSource } from "@wwchen/stack/env";
import {
  connectionHostOf,
  endpointOf,
  isLoopbackUrl,
  namesHostInQuery,
  productionHostOf,
} from "@wwchen/stack-db/target";
import { type AssumeConfig, environmentOf } from "./config.ts";

/** How signing in without mail is available: not at all, with no secret (`open`), or only with `PREVIEW_SIGN_IN_SECRET` (`secret`). */
export type WithoutMail = false | "open" | "secret";

/**
 * Whether the database is one a mail-free sign-in may touch: this machine's, or one that is known not to be production's. Anything unknown counts as production: a connection string that does not parse, one whose host pg would read differently and that cannot be decoded (`connectionHostOf`), one whose query names its host (`host=`, `hostaddr=`), and a remote database with no usable `PRODUCTION_DATABASE_HOST` to compare against.
 */
function databaseIsSafe(source: EnvSource): boolean {
  const url = source.DATABASE_URL;
  if (!url || namesHostInQuery(url)) return false;
  const host = connectionHostOf(url);
  if (host === undefined || host === "") return false;
  if (isLoopbackUrl(url)) return true;
  const production = productionHostOf(source.PRODUCTION_DATABASE_HOST);
  if (production === undefined) return false;
  return endpointOf(host) !== endpointOf(production);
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
    else if (setting === "secret" && (source.PREVIEW_SIGN_IN_SECRET ?? "").trim().length >= 32)
      mode = "secret";
  } else if (environment === "development") {
    if (config.signInWithoutMail.development) mode = "open";
  }
  return mode !== false && databaseIsSafe(source) ? mode : false;
}
