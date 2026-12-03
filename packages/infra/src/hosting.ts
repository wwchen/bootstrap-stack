// The linked Vercel project's metadata for `stack doctor`, and infra's own checks of it. Reads metadata only — each variable's name, type, targets, id, git branch, and the integration fields (`configurationId`, `comment`) — through the Vercel REST API (`vercel api`), without `decrypt`. A value is dropped the moment the response is parsed, and never printed.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { CommandContext, DoctorFacts, EnvVarMeta, Finding } from "@wwchen/stack";

export type { EnvVarMeta };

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

/** Infra's checks: the framework preset, and whether every variable was read. */
export function hostingChecks(h: DoctorFacts): Finding[] {
  const findings: Finding[] = [];
  const preset = h.framework ?? "Other";
  if (h.vercelJsonFramework !== undefined && h.vercelJsonFramework !== "nextjs") {
    findings.push({
      severity: "error",
      message: `vercel.json sets "framework": ${JSON.stringify(h.vercelJsonFramework)}, which overrides the project's preset; set it to "nextjs".`,
    });
  } else if (h.framework !== "nextjs") {
    if (h.vercelJsonFramework === "nextjs") {
      findings.push({
        severity: "info",
        message: `The project's framework preset is ${preset}, but vercel.json's "framework": "nextjs" overrides it.`,
      });
    } else {
      findings.push({
        severity: "error",
        message:
          `The project's framework preset is ${preset}, not Next.js, and vercel.json sets no framework: ` +
          'Vercel will not serve the app as Next.js. Add "framework": "nextjs" to vercel.json ' +
          "(or set the preset in Project Settings, Build and Deployment).",
      });
    }
  }
  if (h.truncated) {
    findings.push({
      severity: "info",
      message: "The project has more variables than one API page; only the first was checked.",
    });
  }
  return findings;
}

type Vercel = Pick<CommandContext, "cwd" | "exec">;

/** Runs `vercel api <path>`; a failure names the endpoint and exit code, never the response. */
async function vercelApi(ctx: Vercel, path: string): Promise<Record<string, unknown>> {
  const { stdout, code } = await ctx.exec("vercel", ["api", path, "--raw"]);
  if (code !== 0) {
    throw new Error(
      `vercel api ${path.split("?")[0]} failed (exit ${code}). Is the Vercel CLI signed in (\`vercel login\`)?`,
    );
  }
  try {
    return JSON.parse(stdout) as Record<string, unknown>;
  } catch {
    throw new Error(`vercel api ${path.split("?")[0]} did not answer with JSON.`);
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
    throw new Error(`${path} is not valid JSON.`);
  }
}

/**
 * The linked project (`.vercel/project.json`, written by `vercel link`), its preset and its variables' metadata from the Vercel API, and the app's `vercel.json`.
 */
export async function readHosting(ctx: Vercel): Promise<DoctorFacts> {
  const link = readJsonFile(join(ctx.cwd, ".vercel", "project.json"));
  if (!link) {
    throw new Error("this directory is not linked to a Vercel project: run `vercel link`.");
  }
  const projectId = str(link.projectId);
  if (!projectId) throw new Error(".vercel/project.json has no projectId: run `vercel link`.");
  const orgId = str(link.orgId);
  const query = orgId?.startsWith("team_") ? `?teamId=${encodeURIComponent(orgId)}` : "";
  const id = encodeURIComponent(projectId);

  const project = await vercelApi(ctx, `/v9/projects/${id}${query}`);
  const listed = await vercelApi(ctx, `/v10/projects/${id}/env${query}`);
  const rawEnvs = Array.isArray(listed.envs) ? listed.envs : [];
  const next = (listed.pagination as { next?: unknown } | undefined)?.next;

  const vercelJson = readJsonFile(join(ctx.cwd, "vercel.json")) ?? {};
  return {
    project: str(project.name) ?? projectId,
    framework: str(project.framework) ?? null,
    vercelJsonFramework:
      "framework" in vercelJson ? ((vercelJson.framework as string | null) ?? null) : undefined,
    envs: rawEnvs.map(envVarMeta),
    truncated: next !== undefined && next !== null,
  };
}
