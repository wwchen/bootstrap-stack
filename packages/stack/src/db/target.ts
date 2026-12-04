import { NODE_ENVS } from "../stack/contracts.ts";

/** True only when `connectionString` parses and its host is this machine. Unparseable is not local. */
export function isLoopbackUrl(connectionString: string | undefined): boolean {
  if (!connectionString) return false;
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
  const [first, ...rest] = host.split(".");
  return [first.replace(/-pooler$/, ""), ...rest].join(".");
}

export type DatabaseTargetOptions = {
  nodeEnv: string | undefined;
  /** `ALLOW_REMOTE_DATABASE`; only "1" opens the guard. */
  allowRemote: string | undefined;
  /** `ENV_FILE`: set when the caller named an env file on purpose (e.g. `.env.production-admin`). */
  envFile: string | undefined;
  /** `PRODUCTION_DATABASE_HOST`: production's Neon host, pooled or direct. */
  productionHost: string | undefined;
};

/**
 * Local tooling (dev server, scripts, drizzle-kit, psql) works against a Neon dev branch, and must not reach production by accident — a dev branch's URL and production's differ only in the endpoint. So a remote database is allowed only when `PRODUCTION_DATABASE_HOST` names production and this URL is a different endpoint. Production itself is exempt, a loopback database (the tests' PGlite) always passes, and a command that opted in with `ENV_FILE=…` or `ALLOW_REMOTE_DATABASE=1` is deliberate. Throws; the message names the host only, never the credentials.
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
  if ((productionHost ?? "").trim() === "") {
    throw new Error(
      `Refusing to use a remote database (host: ${host}) without PRODUCTION_DATABASE_HOST: set it ` +
        "to production's Neon host so local tooling can tell your dev branch from production. " +
        optIn,
    );
  }
  if (endpointOf(connectionString) === endpointOf(productionHost ?? "")) {
    throw new Error(
      `Refusing to use the production database (host: ${host}) from local tooling. Point ` +
        `DATABASE_URL at your Neon dev branch. ${optIn}`,
    );
  }
}
