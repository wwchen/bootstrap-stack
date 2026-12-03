// The database's share of `stack vercel-build` and `stack doctor` (a composed hosting package's commands): the migrate build step, and the checks of the database variables, the Neon Vercel integration and the core's own secrets. The built-in package contributes them; never re-exported from `db/index.ts`, because it reaches the CLI's `migrate`.
//
// The build step, Neon's documented pattern: the build applies the migrations, so the deployment never goes live on a schema it was not built for.
// - Preview: migrates the one shared `preview` branch (see `stack neon reset-preview`), which lacks this PR's new migrations. Refuses if any of its database URLs turns out to be production.
// - Production: migrates production's database. A failed migration fails the build, so the new code never goes live on a schema it was not built for. The old deployment keeps serving while this runs, which is why every migration must be expand-then-contract.
// - Anything else (a local run): does nothing.
import { CliError } from "../cli/context.ts";
import { migrate } from "../cli/neon.ts";
import type {
  BuildStep,
  CommandContext,
  DoctorFacts,
  EnvVarMeta,
  Finding,
  Severity,
} from "../stack/contracts.ts";
import { endpointOf } from "./index.ts";

/** Every variable the stack's env reads a database connection from. */
export const DATABASE_URL_VARIABLES = ["DATABASE_URL", "DATABASE_URL_UNPOOLED"] as const;

/** What the Neon Vercel integration writes on every variable it creates. */
export const NEON_INTEGRATION_COMMENT =
  "The Neon Postgres integration sets this environment variable automatically";

/** The core's secrets a preview must hold its own value of, never production's (runbook §3). */
const PREVIEW_OWN_SECRETS = ["TOKEN_ENCRYPTION_KEY", "CRON_SECRET"] as const;

type Target = "production" | "preview" | "development";

const hostOf = (url: string): string => {
  try {
    return new URL(url).hostname;
  } catch {
    return "(unparseable URL)";
  }
};

/**
 * A deployment that migrates needs a database URL. drizzle.config.ts migrates through the direct (unpooled) endpoint when it is set, bypassing PgBouncer; without it, through the pooler.
 */
function requireDatabaseUrl(ctx: CommandContext, environment: string): void {
  if (!ctx.env.DATABASE_URL_UNPOOLED && !ctx.env.DATABASE_URL) {
    // Not the Neon integration: its preview branches are cut from production, with its data.
    const where =
      environment === "Preview"
        ? "the `preview` branch's URL from `stack neon reset-preview`, scoped to Preview"
        : "production's URL, scoped to Production";
    throw new CliError(
      `${environment} deployment with no DATABASE_URL: set it in Vercel (${where}).`,
    );
  }
  if (!ctx.env.DATABASE_URL_UNPOOLED) {
    ctx.error(`[build] ${environment}: no DATABASE_URL_UNPOOLED; migrating through the pooler.`);
  }
}

/** Migrates a Preview or Production deployment's database before `next build`; a refusal or a failed migration throws, which fails the build. */
export const migrateStep: BuildStep = {
  name: "migrate",
  async run(ctx) {
    const environment = ctx.env.VERCEL_ENV;
    if (environment !== "preview" && environment !== "production") return;
    requireDatabaseUrl(ctx, environment === "preview" ? "Preview" : "Production");

    if (environment === "preview") {
      // A backstop for a mis-scoped variable: a preview must never migrate or serve production. Every database URL is checked, not just the one migrate uses: the running preview reads DATABASE_URL, and Vercel previews run with NODE_ENV=production, so assertDevDatabase does not catch it at runtime. Pooled and direct hosts of one endpoint compare equal (endpointOf), whichever form each variable holds. Not optional: without production's host there is nothing to check against, and the host is not a secret, so it is set for every environment.
      const productionHost = ctx.env.PRODUCTION_DATABASE_HOST ?? "";
      if (productionHost.trim() === "") {
        throw new CliError(
          "PRODUCTION_DATABASE_HOST is not set on Preview, so this build cannot tell the " +
            "preview database from production. Set it in Vercel for all environments " +
            "(production's direct host, not a secret); see the runbook.",
        );
      }
      for (const name of DATABASE_URL_VARIABLES) {
        const value = ctx.env[name];
        if (value && endpointOf(value) === endpointOf(productionHost)) {
          throw new CliError(
            `This preview's ${name} (${hostOf(value)}) is production (${productionHost.trim()}). ` +
              "Refusing to migrate or build; scope it to the `preview` branch (see the runbook).",
          );
        }
      }
    }

    ctx.log(`[build] ${environment}: migrating before the build.`);
    // The database is remote by design; the guard's opt-in says this command means it.
    const status = await migrate(ctx, { ...ctx.env, ALLOW_REMOTE_DATABASE: "1" });
    if (status !== 0) throw new CliError(`drizzle-kit migrate failed (exit ${status}).`);
  },
};

/** Variables named `key` that apply to every deployment of `target`: no single git branch. */
const covering = (h: DoctorFacts, key: string, target: Target) =>
  h.envs.filter((v) => v.key === key && v.target.includes(target) && !v.gitBranch);

const fromNeonIntegration = (v: EnvVarMeta) =>
  (v.configurationId !== undefined && v.gitBranch !== undefined) ||
  (v.comment?.includes(NEON_INTEGRATION_COMMENT) === true && v.target.includes("preview"));

/** The database's and the core's variables, on metadata alone. */
export async function databaseChecks(h: DoctorFacts): Promise<Finding[]> {
  const findings: Finding[] = [];
  const add = (severity: Severity, message: string) => findings.push({ severity, message });

  const integration = h.envs.filter(fromNeonIntegration);
  if (integration.length > 0) {
    const names = [
      ...new Set(integration.map((v) => (v.gitBranch ? `${v.key} (${v.gitBranch})` : v.key))),
    ];
    add(
      "error",
      `The Neon Vercel integration is creating per-preview database variables: ${names.join(", ")}. ` +
        "It cuts each preview's branch from production, copying production's data into previews. " +
        "Turn off its preview branching (Vercel, Integrations, Neon), remove these variables, and " +
        "point Preview at the shared `preview` branch: `stack neon reset-preview --set-vercel`.",
    );
  }

  for (const key of PREVIEW_OWN_SECRETS) {
    const shared = h.envs.filter(
      (v) => v.key === key && v.target.includes("production") && v.target.includes("preview"),
    );
    if (shared.length > 0) {
      add(
        "warning",
        `${key} is one variable for Production and Preview: give Preview its own value, so a ` +
          "preview can never use production's.",
      );
    }
  }

  for (const target of ["production", "preview", "development"] as const) {
    if (covering(h, "PRODUCTION_DATABASE_HOST", target).length === 0) {
      add(
        target === "development" ? "warning" : "error",
        `PRODUCTION_DATABASE_HOST is not set for ${target}: set production's direct host (not a ` +
          "secret) in every environment, so builds and local tooling can refuse production." +
          (target === "preview" ? " `stack vercel-build` refuses a preview build without it." : ""),
      );
    }
  }

  if (covering(h, "DATABASE_URL_UNPOOLED", "production").length === 0) {
    add(
      "warning",
      "DATABASE_URL_UNPOOLED is not set for Production, so migrations run through the pooler. " +
        "Set it to production's direct (non -pooler) URL.",
    );
  }

  if (covering(h, "DATABASE_URL", "preview").length === 0) {
    add(
      "error",
      "Preview has no DATABASE_URL, so every preview build fails. Run `stack neon reset-preview " +
        "--set-vercel` to point Preview at the shared `preview` branch.",
    );
  } else {
    add(
      "info",
      "Whether Preview's DATABASE_URL is production's database can only be told from its value, " +
        "which doctor never reads; `stack vercel-build` refuses that at build time.",
    );
  }

  return findings;
}
