// The database's share of `stack vercel-build` and `stack doctor` (a composed hosting package's commands): the migrate build step, and the checks of the database variables and the Neon Vercel integration. This package's `./stack` entry contributes them; never re-exported from `index.ts`, because it reaches the commands' `migrate`.
//
// The build step, Neon's documented pattern: the build applies the migrations, so the deployment never goes live on a schema it was not built for.
// - Preview: migrates the one shared `preview` branch (see `stack neon reset-preview`), which lacks this PR's new migrations. Refuses if any of its database URLs turns out to be production.
// - Production: migrates production's database. A failed migration fails the build, so the new code never goes live on a schema it was not built for. The old deployment keeps serving while this runs, which is why every migration must be expand-then-contract.
// - Anything else (a local run): does nothing.
import {
  type BuildStep,
  type CommandContext,
  type DoctorFacts,
  type EnvVarMeta,
  type Finding,
  SEVERITY,
  type Severity,
  type VariableOf,
  VERCEL_TARGET,
  type VercelTarget,
} from "@wwchen/stack";
import { migrate } from "./cli/neon.ts";
import type { dbEnv } from "./env.ts";
import { connectionHostOf, endpointOf, namesHostInQuery, productionHostOf } from "./target.ts";

type DbVariable = VariableOf<typeof dbEnv>;
const DATABASE_URL = "DATABASE_URL" satisfies DbVariable;
const DATABASE_URL_UNPOOLED = "DATABASE_URL_UNPOOLED" satisfies DbVariable;
const PRODUCTION_DATABASE_HOST = "PRODUCTION_DATABASE_HOST" satisfies DbVariable;

/** Every variable the stack's env reads a database connection from. */
export const DATABASE_URL_VARIABLES = [DATABASE_URL, DATABASE_URL_UNPOOLED] as const;

/** What the Neon Vercel integration writes on every variable it creates. */
export const NEON_INTEGRATION_COMMENT =
  "The Neon Postgres integration sets this environment variable automatically";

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
  if (!ctx.env[DATABASE_URL_UNPOOLED] && !ctx.env[DATABASE_URL]) {
    // Not the Neon integration: its preview branches are cut from production, with its data.
    const where =
      environment === "Preview"
        ? "the `preview` branch's URL from `stack neon reset-preview`, scoped to Preview"
        : "production's URL, scoped to Production";
    throw new Error(
      `${environment} deployment with no ${DATABASE_URL}: set it in Vercel (${where}).`,
    );
  }
  if (!ctx.env[DATABASE_URL_UNPOOLED]) {
    ctx.error(`[build] ${environment}: no ${DATABASE_URL_UNPOOLED}; migrating through the pooler.`);
  }
}

/** Migrates a Preview or Production deployment's database before `next build`; a refusal or a failed migration throws, which fails the build. */
export const migrateStep: BuildStep = {
  name: "migrate",
  async run(ctx) {
    const environment = ctx.env.VERCEL_ENV;
    if (environment !== VERCEL_TARGET.preview && environment !== VERCEL_TARGET.production) return;
    requireDatabaseUrl(ctx, environment === VERCEL_TARGET.preview ? "Preview" : "Production");

    if (environment === VERCEL_TARGET.preview) {
      // A backstop for a mis-scoped variable: a preview must never migrate or serve production. Every database URL is checked, not just the one migrate uses: the running preview reads DATABASE_URL, and Vercel previews run with NODE_ENV=production, so assertDevDatabase does not catch it at runtime. Pooled and direct hosts of one endpoint compare equal (endpointOf), whichever form each variable holds, each host read as pg connects to it (connectionHostOf) and none left to PGHOST, and `PRODUCTION_DATABASE_HOST` is read as the local guards read it (productionHostOf). Not optional: without production's host there is nothing to check against, and the host is not a secret, so it is set for every environment.
      const productionHost = ctx.env[PRODUCTION_DATABASE_HOST] ?? "";
      if (productionHost.trim() === "") {
        throw new Error(
          `${PRODUCTION_DATABASE_HOST} is not set on Preview, so this build cannot tell the ` +
            "preview database from production. Set it in Vercel for all environments " +
            "(production's direct host, not a secret); see the runbook.",
        );
      }
      const production = productionHostOf(productionHost);
      if (production === undefined) {
        throw new Error(
          `${PRODUCTION_DATABASE_HOST} on Preview is not a host, so this build cannot tell the ` +
            "preview database from production. Set it to production's direct host; see the runbook.",
        );
      }
      for (const name of DATABASE_URL_VARIABLES) {
        const value = ctx.env[name];
        if (value && namesHostInQuery(value)) {
          throw new Error(
            `This preview's ${name} names its host in the query (host= or hostaddr=), which ` +
              "overrides the host it shows. Refusing to migrate or build; put the host in the URL itself.",
          );
        }
        if (value && connectionHostOf(value) === "") {
          throw new Error(
            `This preview's ${name} has no host, so pg would connect to PGHOST, else localhost, ` +
              "which this build cannot check. Refusing to migrate or build; put the host in the URL itself.",
          );
        }
        if (value && connectionHostOf(value) === undefined) {
          throw new Error(
            `This preview's ${name} has a host this build cannot read as pg reads it ` +
              `(${hostOf(value)}): it does not parse, does not decode, or is still percent-encoded ` +
              "once decoded. Refusing to migrate or build; write the host without percent-encoding.",
          );
        }
        if (value && endpointOf(value) === endpointOf(production)) {
          throw new Error(
            `This preview's ${name} (${hostOf(value)}) is production (${productionHost.trim()}). ` +
              "Refusing to migrate or build; scope it to the `preview` branch (see the runbook).",
          );
        }
      }
    }

    ctx.log(`[build] ${environment}: migrating before the build.`);
    // The database is remote by design; the guard's opt-in says this command means it.
    const status = await migrate(ctx, { ...ctx.env, ALLOW_REMOTE_DATABASE: "1" });
    if (status !== 0) throw new Error(`drizzle-kit migrate failed (exit ${status}).`);
  },
};

/** Variables named `key` that apply to every deployment of `target`: no single git branch. */
const covering = (h: DoctorFacts, key: DbVariable, target: VercelTarget) =>
  h.envs.filter((v) => v.key === key && v.target.includes(target) && !v.gitBranch);

const fromNeonIntegration = (v: EnvVarMeta) =>
  (v.configurationId !== undefined && v.gitBranch !== undefined) ||
  (v.comment?.includes(NEON_INTEGRATION_COMMENT) === true &&
    v.target.includes(VERCEL_TARGET.preview));

/** The database's variables and the Neon integration, on metadata alone. */
export async function databaseChecks(h: DoctorFacts): Promise<Finding[]> {
  const findings: Finding[] = [];
  const add = (severity: Severity, message: string) => findings.push({ severity, message });

  const integration = h.envs.filter(fromNeonIntegration);
  if (integration.length > 0) {
    const names = [
      ...new Set(integration.map((v) => (v.gitBranch ? `${v.key} (${v.gitBranch})` : v.key))),
    ];
    add(
      SEVERITY.error,
      `The Neon Vercel integration is creating per-preview database variables: ${names.join(", ")}. ` +
        "It cuts each preview's branch from production, copying production's data into previews. " +
        "Turn off its preview branching (Vercel, Integrations, Neon), remove these variables, and " +
        "point Preview at the shared `preview` branch: `stack neon reset-preview --set-vercel`.",
    );
  }

  for (const target of Object.values(VERCEL_TARGET)) {
    if (covering(h, PRODUCTION_DATABASE_HOST, target).length === 0) {
      add(
        target === VERCEL_TARGET.development ? SEVERITY.warning : SEVERITY.error,
        `${PRODUCTION_DATABASE_HOST} is not set for ${target}: set production's direct host (not a ` +
          "secret) in every environment, so builds and local tooling can refuse production." +
          (target === VERCEL_TARGET.preview
            ? " `stack vercel-build` refuses a preview build without it."
            : ""),
      );
    }
  }

  if (covering(h, DATABASE_URL_UNPOOLED, VERCEL_TARGET.production).length === 0) {
    add(
      SEVERITY.warning,
      `${DATABASE_URL_UNPOOLED} is not set for Production, so migrations run through the pooler. ` +
        "Set it to production's direct (non -pooler) URL.",
    );
  }

  if (covering(h, DATABASE_URL, VERCEL_TARGET.preview).length === 0) {
    add(
      SEVERITY.error,
      `Preview has no ${DATABASE_URL}, so every preview build fails. Run \`stack neon reset-preview ` +
        "--set-vercel` to point Preview at the shared `preview` branch.",
    );
  } else {
    add(
      SEVERITY.info,
      `Whether Preview's ${DATABASE_URL} is production's database can only be told from its value, ` +
        "which doctor never reads; `stack vercel-build` refuses that at build time.",
    );
  }

  return findings;
}
