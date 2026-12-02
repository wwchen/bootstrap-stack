// `stack vercel-build` — Vercel's build command. Neon's documented pattern: the build applies the
// migrations, so the deployment never goes live on a schema it was not built for.
//
// - Preview: migrates the one shared `preview` branch (see `stack neon reset-preview`), which lacks
//   this PR's new migrations. Refuses if any of its database URLs turns out to be production.
// - Production: migrates production's database, then builds. A failed migration fails the build,
//   so the new code never goes live on a schema it was not built for. The old deployment keeps
//   serving while this runs, which is why every migration must be expand-then-contract.
// - Anything else (a local run): only builds.
import { endpointOf } from "../db/index.ts";
import { type Cli, CliError } from "./context.ts";
import { migrate } from "./neon.ts";

/** Every variable the stack's env reads a database connection from. */
export const DATABASE_URL_VARIABLES = ["DATABASE_URL", "DATABASE_URL_UNPOOLED"] as const;

const hostOf = (url: string): string => {
  try {
    return new URL(url).hostname;
  } catch {
    return "(unparseable URL)";
  }
};

/**
 * A deployment that migrates needs a database URL. drizzle.config.ts migrates through the direct
 * (unpooled) endpoint when it is set, bypassing PgBouncer; without it, through the pooler.
 */
function requireDatabaseUrl(cli: Cli, environment: string): void {
  if (!cli.env.DATABASE_URL_UNPOOLED && !cli.env.DATABASE_URL) {
    // Not the Neon integration: its preview branches are cut from production, with its data.
    const where =
      environment === "Preview"
        ? "the `preview` branch's URL from `stack neon reset-preview`, scoped to Preview"
        : "production's URL, scoped to Production";
    throw new CliError(
      `[build] ${environment} deployment with no DATABASE_URL: set it in Vercel (${where}).`,
    );
  }
  if (!cli.env.DATABASE_URL_UNPOOLED) {
    cli.error(`[build] ${environment}: no DATABASE_URL_UNPOOLED; migrating through the pooler.`);
  }
}

export async function vercelBuild(cli: Cli): Promise<number> {
  const environment = cli.env.VERCEL_ENV;

  if (environment === "preview" || environment === "production") {
    requireDatabaseUrl(cli, environment === "preview" ? "Preview" : "Production");

    if (environment === "preview") {
      // A backstop for a mis-scoped variable: a preview must never migrate or serve production.
      // Every database URL is checked, not just the one migrate uses: the running preview reads
      // DATABASE_URL, and Vercel previews run with NODE_ENV=production, so assertDevDatabase does
      // not catch it at runtime. Pooled and direct hosts of one endpoint compare equal
      // (endpointOf), whichever form each variable holds. Not optional: without production's host
      // there is nothing to check against, and the host is not a secret, so it is set for every
      // environment.
      const productionHost = cli.env.PRODUCTION_DATABASE_HOST ?? "";
      if (productionHost.trim() === "") {
        throw new CliError(
          "[build] PRODUCTION_DATABASE_HOST is not set on Preview, so this build cannot tell the " +
            "preview database from production. Set it in Vercel for all environments " +
            "(production's direct host, not a secret); see the runbook.",
        );
      }
      for (const name of DATABASE_URL_VARIABLES) {
        const value = cli.env[name];
        if (value && endpointOf(value) === endpointOf(productionHost)) {
          throw new CliError(
            `[build] This preview's ${name} (${hostOf(value)}) is production (${productionHost.trim()}). ` +
              "Refusing to migrate or build; scope it to the `preview` branch (see the runbook).",
          );
        }
      }
    }

    cli.log(`[build] ${environment}: migrating before the build.`);
    // The database is remote by design; the guard's opt-in says this command means it.
    const status = await migrate(cli, { ...cli.env, ALLOW_REMOTE_DATABASE: "1" });
    if (status !== 0) return status;
  }

  return (await cli.exec("pnpm", ["exec", "next", "build"], { env: cli.env, inherit: true })).code;
}
