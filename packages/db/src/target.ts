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

/**
 * A host as a URL writes it, read as pg reads it: pg-connection-string percent-decodes the host before it connects, while `URL` keeps a non-special scheme's (postgres:) host encoded and in its own case, so `ep%2Dprod-1…` is `ep-prod-1…`. Lower-cased. Undefined for a host that does not decode, or that still holds a `%` once decoded: no guard can say which database that is.
 */
function hostAsPgReadsIt(host: string): string | undefined {
  let decoded: string;
  try {
    decoded = decodeURIComponent(host);
  } catch {
    return undefined;
  }
  return decoded.includes("%") ? undefined : decoded.toLowerCase();
}

/**
 * The host pg connects to for `connectionString`, decoded and lower-cased; "" for a URL with no host, which pg takes from `PGHOST`, else localhost, so no guard can say which database that is. Undefined for a string that does not parse, or a host that does not decode or still holds a `%` once decoded: every guard treats that as unknown, so as production. Reads the URL's host only; `namesHostInQuery` covers a host the query names.
 */
export function connectionHostOf(connectionString: string): string | undefined {
  let host: string;
  try {
    host = new URL(connectionString).hostname;
  } catch {
    // pg-connection-string reads `user:pass@/db`, which URL refuses, as a URL with no host.
    return connectionString.includes("@/") && canParse(connectionString.replace("@/", "@h/"))
      ? ""
      : undefined;
  }
  return hostAsPgReadsIt(host);
}

function canParse(url: string): boolean {
  try {
    new URL(url);
    return true;
  } catch {
    return false;
  }
}

/** True only when `connectionString` parses, the host pg connects to is this machine, and its query names no other host. Unparseable, or a host that cannot be read, is not local. */
export function isLoopbackUrl(connectionString: string | undefined): boolean {
  if (!connectionString) return false;
  if (namesHostInQuery(connectionString)) return false;
  const hostname = connectionHostOf(connectionString);
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";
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
 * Production's database host as `PRODUCTION_DATABASE_HOST` gives it — a bare host, a host with a port, either with a trailing dot, or a whole connection string, its host percent-encoded or not — as a lower-cased, decoded host name with no port or trailing dot; undefined for anything else. Both guards that compare a database with production's read the variable through here.
 */
export function productionHostOf(value: string | undefined): string | undefined {
  const text = (value ?? "").trim();
  if (text === "") return undefined;
  let host: string | undefined;
  if (text.includes("://")) {
    host = connectionHostOf(text);
  } else {
    const match = /^([^:/?#@\s]+)(:\d+)?$/.exec(text);
    host = match ? hostAsPgReadsIt(match[1]) : undefined;
  }
  if (host === undefined) return undefined;
  host = host.replace(/\.$/, "");
  return HOST_NAME.test(host) ? host : undefined;
}

/**
 * A Neon endpoint's identity, the same for its pooled and direct hosts: `ep-x-123-pooler.us-east-2.aws.neon.tech` and `ep-x-123.us-east-2.aws.neon.tech` are one database. Accepts a bare host or a whole connection string, and reads the host as pg connects to it (decoded). A host that cannot be read stays as written, so a guard checks `connectionHostOf` before it compares.
 */
export function endpointOf(hostOrUrl: string): string {
  let host = hostOrUrl.trim();
  host =
    (host.includes("://") ? connectionHostOf(host) : hostAsPgReadsIt(host)) ?? host.toLowerCase();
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
 * Local tooling (dev server, scripts, drizzle-kit, psql) works against a Neon dev branch, and must not reach production by accident — a dev branch's URL and production's differ only in the endpoint. So a remote database is allowed only when `PRODUCTION_DATABASE_HOST` names production and this URL is a different endpoint, read as pg connects to it (`connectionHostOf`), whose query names no other host. A URL with no host is refused: pg takes its host from `PGHOST`, else localhost, which the guard cannot see. Production itself is exempt, a loopback database (the tests' PGlite) always passes, and a command that opted in with `ENV_FILE=…` or `ALLOW_REMOTE_DATABASE=1` is deliberate. Throws; the message names the host only, never the credentials.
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
  if (connectionHostOf(connectionString) === "") {
    throw new Error(
      "Refusing a DATABASE_URL with no host: pg then connects to PGHOST, else localhost, which " +
        `this guard cannot see. Put the host in the URL itself. ${optIn}`,
    );
  }
  if (connectionHostOf(connectionString) === undefined) {
    throw new Error(
      `Refusing a DATABASE_URL whose host cannot be read as pg reads it (host: ${host}): it does ` +
        `not parse, does not decode, or is still percent-encoded once decoded. Write the host ` +
        `without percent-encoding. ${optIn}`,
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
