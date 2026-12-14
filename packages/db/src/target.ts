import { NODE_ENVS } from "@wwchen/stack";

/**
 * True when the connection string's query names a host: `host` or `hostaddr` (any case) there overrides the host the URL shows when pg connects, so `postgresql://u:p@localhost/app?host=<production>` reaches production. False for a string that does not parse.
 */
export function namesHostInQuery(connectionString: string): boolean {
  try {
    for (const key of new URL(connectionString).searchParams.keys()) {
      const name = key.toLowerCase();
      if (name === "host" || name === "hostaddr") return true;
    }
    return false;
  } catch {
    return false;
  }
}

/** True only when `connectionString` parses, its host is this machine, and its query names no other host. Unparseable is not local. */
export function isLoopbackUrl(connectionString: string | undefined): boolean {
  if (!connectionString) return false;
  if (namesHostInQuery(connectionString)) return false;
  try {
    // Non-special schemes (postgres:) keep the host's case, so lowercase it here.
    const hostname = new URL(connectionString).hostname.toLowerCase();
    return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";
  } catch {
    return false;
  }
}

/** The host alone — never the userinfo — so it is safe to put in an error message. */
function hostOf(connectionString: string): string {
  try {
    return new URL(connectionString).hostname || "(no host)";
  } catch {
    return "(unparseable URL)";
  }
}

/** A host name with a domain: letters, digits and hyphens in two or more dot-separated labels. */
const HOST_NAME = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/;

/**
 * Production's database host as `PRODUCTION_DATABASE_HOST` gives it — a bare host, a host with a port, either with a trailing dot, or a whole connection string — as a lower-cased host name with no port or trailing dot; undefined for anything else. Both guards that compare a database with production's read the variable through here.
 */
export function productionHostOf(value: string | undefined): string | undefined {
  const text = (value ?? "").trim().toLowerCase();
  if (text === "") return undefined;
  let host: string;
  if (text.includes("://")) {
    try {
      host = new URL(text).hostname;
    } catch {
      return undefined;
    }
  } else {
    const match = /^([^:/?#@\s]+)(:\d+)?$/.exec(text);
    if (!match) return undefined;
    host = match[1];
  }
  host = host.replace(/\.$/, "");
  return HOST_NAME.test(host) ? host : undefined;
}

/**
 * A Neon endpoint's identity, the same for its pooled and direct hosts: `ep-x-123-pooler.us-east-2.aws.neon.tech` and `ep-x-123.us-east-2.aws.neon.tech` are one database. Accepts a bare host or a whole connection string.
 */
export function endpointOf(hostOrUrl: string): string {
  let host = hostOrUrl.trim().toLowerCase();
  if (host.includes("://")) {
    try {
      host = new URL(host).hostname;
    } catch {
      return host;
    }
  }
  host = host.replace(/\.$/, "");
  const [first, ...rest] = host.split(".");
  return [first.replace(/-pooler$/, ""), ...rest].join(".");
}

export type DatabaseTargetOptions = {
  nodeEnv: string | undefined;
  /** `ALLOW_REMOTE_DATABASE`; only "1" opens the guard. */
  allowRemote: string | undefined;
  /** `ENV_FILE`: set when the caller named an env file on purpose (e.g. `.env.production-admin`). */
  envFile: string | undefined;
  /** `PRODUCTION_DATABASE_HOST`: production's Neon host, pooled or direct, as `productionHostOf` reads it. */
  productionHost: string | undefined;
};

/**
 * Local tooling (dev server, scripts, drizzle-kit, psql) works against a Neon dev branch, and must not reach production by accident — a dev branch's URL and production's differ only in the endpoint. So a remote database is allowed only when `PRODUCTION_DATABASE_HOST` names production and this URL is a different endpoint whose query names no other host. Production itself is exempt, a loopback database (the tests' PGlite) always passes, and a command that opted in with `ENV_FILE=…` or `ALLOW_REMOTE_DATABASE=1` is deliberate. Throws; the message names the host only, never the credentials.
 */
export function assertDevDatabase(
  connectionString: string | undefined,
  { nodeEnv, allowRemote, envFile, productionHost }: DatabaseTargetOptions,
): void {
  if (nodeEnv === NODE_ENVS.production) return;
  if (isLoopbackUrl(connectionString)) return;
  if (allowRemote === "1") return;
  if ((envFile ?? "").trim() !== "") return;

  const host = connectionString ? hostOf(connectionString) : "(not set)";
  const optIn = "Use `ENV_FILE=<production env file> …` for a deliberate production command.";
  if (!connectionString) {
    throw new Error(
      `Refusing to run with no DATABASE_URL. Point it at your Neon dev branch. ${optIn}`,
    );
  }
  if (namesHostInQuery(connectionString)) {
    throw new Error(
      `Refusing a DATABASE_URL whose query names the host (host= or hostaddr=), which overrides ` +
        `the host it shows (host: ${host}). Put the host in the URL itself. ${optIn}`,
    );
  }
  if ((productionHost ?? "").trim() === "") {
    throw new Error(
      `Refusing to use a remote database (host: ${host}) without PRODUCTION_DATABASE_HOST: set it ` +
        "to production's Neon host so local tooling can tell your dev branch from production. " +
        optIn,
    );
  }
  const production = productionHostOf(productionHost);
  if (production === undefined) {
    throw new Error(
      "Refusing to use a remote database: PRODUCTION_DATABASE_HOST is not a host. Set it to " +
        "production's Neon host (a host, host:port, or connection string). " +
        optIn,
    );
  }
  if (endpointOf(connectionString) === endpointOf(production)) {
    throw new Error(
      `Refusing to use the production database (host: ${host}) from local tooling. Point ` +
        `DATABASE_URL at your Neon dev branch. ${optIn}`,
    );
  }
}
