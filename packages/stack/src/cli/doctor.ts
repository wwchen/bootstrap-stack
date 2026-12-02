// `stack doctor` — a read-only audit of the linked Vercel project's hosting setup: the framework preset, and the environment variables the stack depends on. Prints its findings, errors first, and exits non-zero when any is an error. Changes nothing.
//
// It reads metadata only — each variable's name, type, targets, id, git branch, and the integration fields (`configurationId`, `comment`) — through the Vercel REST API (`vercel api`), without `decrypt`. A value is dropped the moment the response is parsed, and never printed: whether Preview's DATABASE_URL is production's database can only be told from its value, so that one is left to `stack vercel-build`, which refuses it at build time.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type Cli, CliError } from "./context.ts";

export type Severity = "error" | "warning" | "info";
export type Finding = { severity: Severity; message: string };

export type Target = "production" | "preview" | "development";

/** One Vercel environment variable, metadata only: there is deliberately no `value`. */
export type EnvVarMeta = {
  id: string;
  key: string;
  type: string;
  target: string[];
  gitBranch?: string;
  configurationId?: string;
  comment?: string;
};

export type Hosting = {
  project: string;
  /** The project's framework preset; null is Vercel's "Other". */
  framework: string | null;
  /** `vercel.json`'s `framework`, which overrides the preset; undefined when it sets none. */
  vercelJsonFramework?: string | null;
  envs: EnvVarMeta[];
  /** The API had more pages of variables than were read. */
  truncated?: boolean;
};

/** What the Neon Vercel integration writes on every variable it creates. */
export const NEON_INTEGRATION_COMMENT =
  "The Neon Postgres integration sets this environment variable automatically";

/** Secrets a preview must hold its own value of, never production's (runbook §3). */
export const PREVIEW_OWN_SECRETS = [
  "BETTER_AUTH_SECRET",
  "TOKEN_ENCRYPTION_KEY",
  "CRON_SECRET",
  "RESEND_API_KEY",
  "GOOGLE_CLIENT_SECRET",
] as const;

const RANK: Record<Severity, number> = { error: 0, warning: 1, info: 2 };

const str = (value: unknown): string | undefined =>
  typeof value === "string" && value !== "" ? value : undefined;

/** The metadata of one API variable; its value (and anything else) is not copied. */
export function envVarMeta(raw: unknown): EnvVarMeta {
  const r = (raw ?? {}) as Record<string, unknown>;
  const target = Array.isArray(r.target) ? r.target : r.target === undefined ? [] : [r.target];
  return {
    id: String(r.id ?? ""),
    key: String(r.key ?? ""),
    type: String(r.type ?? ""),
    target: target.filter((t): t is string => typeof t === "string"),
    gitBranch: str(r.gitBranch),
    configurationId: str(r.configurationId),
    comment: str(r.comment),
  };
}

/** Variables named `key` that apply to every deployment of `target`: no single git branch. */
const covering = (h: Hosting, key: string, target: Target) =>
  h.envs.filter((v) => v.key === key && v.target.includes(target) && !v.gitBranch);

const fromNeonIntegration = (v: EnvVarMeta) =>
  (v.configurationId !== undefined && v.gitBranch !== undefined) ||
  (v.comment?.includes(NEON_INTEGRATION_COMMENT) === true && v.target.includes("preview"));

/** Every check, on metadata alone. Sorted: errors, then warnings, then notes. */
export function audit(h: Hosting): Finding[] {
  const findings: Finding[] = [];
  const add = (severity: Severity, message: string) => findings.push({ severity, message });

  const preset = h.framework ?? "Other";
  if (h.vercelJsonFramework !== undefined && h.vercelJsonFramework !== "nextjs") {
    add(
      "error",
      `vercel.json sets "framework": ${JSON.stringify(h.vercelJsonFramework)}, which overrides the project's preset; set it to "nextjs".`,
    );
  } else if (h.framework !== "nextjs") {
    if (h.vercelJsonFramework === "nextjs") {
      add(
        "info",
        `The project's framework preset is ${preset}, but vercel.json's "framework": "nextjs" overrides it.`,
      );
    } else {
      add(
        "error",
        `The project's framework preset is ${preset}, not Next.js, and vercel.json sets no framework: ` +
          'Vercel will not serve the app as Next.js. Add "framework": "nextjs" to vercel.json ' +
          "(or set the preset in Project Settings, Build and Deployment).",
      );
    }
  }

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

  if (h.truncated) {
    add("info", "The project has more variables than one API page; only the first was checked.");
  }

  return findings.sort((a, b) => RANK[a.severity] - RANK[b.severity]);
}

/** Runs `vercel api <path>`; a failure names the endpoint and exit code, never the response. */
async function vercelApi(cli: Cli, path: string): Promise<Record<string, unknown>> {
  const { stdout, code } = await cli.exec("vercel", ["api", path, "--raw"]);
  if (code !== 0) {
    throw new CliError(
      `vercel api ${path.split("?")[0]} failed (exit ${code}). Is the Vercel CLI signed in (\`vercel login\`)?`,
    );
  }
  try {
    return JSON.parse(stdout) as Record<string, unknown>;
  } catch {
    throw new CliError(`vercel api ${path.split("?")[0]} did not answer with JSON.`);
  }
}

/** A JSON file's object, or undefined when there is no such file. */
function readJsonFile(path: string): Record<string, unknown> | undefined {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw new CliError(`${path} is not valid JSON.`);
  }
}

/**
 * The linked project (`.vercel/project.json`, written by `vercel link`), its preset and its variables' metadata from the Vercel API, and the app's `vercel.json`.
 */
export async function readHosting(cli: Cli): Promise<Hosting> {
  const link = readJsonFile(join(cli.cwd, ".vercel", "project.json"));
  if (!link) {
    throw new CliError("this directory is not linked to a Vercel project: run `vercel link`.");
  }
  const projectId = str(link.projectId);
  if (!projectId) throw new CliError(".vercel/project.json has no projectId: run `vercel link`.");
  const orgId = str(link.orgId);
  const query = orgId?.startsWith("team_") ? `?teamId=${encodeURIComponent(orgId)}` : "";
  const id = encodeURIComponent(projectId);

  const project = await vercelApi(cli, `/v9/projects/${id}${query}`);
  const listed = await vercelApi(cli, `/v10/projects/${id}/env${query}`);
  const rawEnvs = Array.isArray(listed.envs) ? listed.envs : [];
  const next = (listed.pagination as { next?: unknown } | undefined)?.next;

  const vercelJson = readJsonFile(join(cli.cwd, "vercel.json")) ?? {};
  return {
    project: str(project.name) ?? projectId,
    framework: str(project.framework) ?? null,
    vercelJsonFramework:
      "framework" in vercelJson ? ((vercelJson.framework as string | null) ?? null) : undefined,
    envs: rawEnvs.map(envVarMeta),
    truncated: next !== undefined && next !== null,
  };
}

export async function doctor(cli: Cli): Promise<number> {
  const hosting = await readHosting(cli);
  const findings = audit(hosting);
  cli.log(`[doctor] ${hosting.project}: ${hosting.envs.length} environment variables checked`);
  for (const { severity, message } of findings) cli.log(`${severity.padEnd(7)} ${message}`);
  const count = (s: Severity) => findings.filter((f) => f.severity === s).length;
  const errors = count("error");
  const warnings = count("warning");
  cli.log(
    `[doctor] ${errors} error${errors === 1 ? "" : "s"}, ${warnings} warning${warnings === 1 ? "" : "s"}` +
      (errors > 0 ? ": fix the errors before the next deploy." : "."),
  );
  return errors > 0 ? 1 : 0;
}
