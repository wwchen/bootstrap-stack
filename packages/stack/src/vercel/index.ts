// The linked Vercel project's metadata, read through the Vercel CLI (`vercel api`): the project `vercel link` wrote, its variables' metadata and the API's answers. Never asks the API to decrypt: a variable's value is dropped the moment the response is parsed, and never printed. For the `stack` commands that audit or change the project's settings; never part of the app's runtime, and it loads nothing but Node's own modules.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  type CommandContext,
  type DoctorCheck,
  type EnvVarMeta,
  SEVERITY,
  VERCEL_TARGET,
} from "../stack/contracts.ts";

export type { EnvVarMeta };

/** What the reader needs of a command's context: its directory and its `exec`. */
export type VercelContext = Pick<CommandContext, "cwd" | "exec">;

/** The linked project: its id, and the `?teamId=` query its team's API calls carry ("" for a personal account). */
export type LinkedProject = { id: string; query: string };

/** A non-empty string, or undefined: how a field of an API answer or a link file is read. */
export const nonEmptyString = (value: unknown): string | undefined =>
  typeof value === "string" && value !== "" ? value : undefined;

/** A JSON file's object; undefined when there is no such file or it holds no object (`null`, a number). */
export function readJsonFile(path: string): Record<string, unknown> | undefined {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(`${path} is not valid JSON.`);
  }
  return typeof parsed === "object" && parsed !== null
    ? (parsed as Record<string, unknown>)
    : undefined;
}

/** The project `vercel link` wrote in `.vercel/project.json`. */
export function linkedProject(ctx: Pick<VercelContext, "cwd">): LinkedProject {
  const link = readJsonFile(join(ctx.cwd, ".vercel", "project.json"));
  if (!link) {
    throw new Error("this directory is not linked to a Vercel project: run `vercel link`.");
  }
  const id = nonEmptyString(link.projectId);
  if (!id) throw new Error(".vercel/project.json has no projectId: run `vercel link`.");
  const orgId = nonEmptyString(link.orgId);
  return { id, query: orgId?.startsWith("team_") ? `?teamId=${encodeURIComponent(orgId)}` : "" };
}

/** Runs `vercel api <path>`; a failure names the endpoint and exit code, never the response. */
export async function vercelApi(
  ctx: VercelContext,
  path: string,
): Promise<Record<string, unknown>> {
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

/** The metadata of one API variable; its value (and anything else) is not copied. */
export function envVarMeta(raw: unknown): EnvVarMeta {
  const r = (raw ?? {}) as Record<string, unknown>;
  const target = Array.isArray(r.target) ? r.target : r.target === undefined ? [] : [r.target];
  return {
    id: String(r.id ?? ""),
    key: String(r.key ?? ""),
    type: String(r.type ?? ""),
    target: target.filter((t): t is string => typeof t === "string"),
    gitBranch: nonEmptyString(r.gitBranch),
    configurationId: nonEmptyString(r.configurationId),
    comment: nonEmptyString(r.comment),
  };
}

/** The first page of the project's variables, metadata only; `truncated` when the API has more pages. */
export async function listEnvs(
  ctx: VercelContext,
  project: LinkedProject,
): Promise<{ envs: EnvVarMeta[]; truncated: boolean }> {
  const listed = await vercelApi(
    ctx,
    `/v10/projects/${encodeURIComponent(project.id)}/env${project.query}`,
  );
  const next = (listed.pagination as { next?: unknown } | undefined)?.next;
  return {
    envs: (Array.isArray(listed.envs) ? listed.envs : []).map(envVarMeta),
    truncated: next !== undefined && next !== null,
  };
}

/**
 * `stack doctor`'s check that each of `keys`, a package's secrets, holds Preview's own value, never production's (runbook §3): a warning for each that is one variable for Production and Preview, in the order given.
 */
export function previewOwnSecretsCheck(keys: readonly string[]): DoctorCheck {
  const previewOwnSecrets: DoctorCheck = async ({ envs }) =>
    keys
      .filter((key) =>
        envs.some(
          (v) =>
            v.key === key &&
            v.target.includes(VERCEL_TARGET.production) &&
            v.target.includes(VERCEL_TARGET.preview),
        ),
      )
      .map((key) => ({
        severity: SEVERITY.warning,
        message: `${key} is one variable for Production and Preview: give Preview its own value, so a preview can never use production's.`,
      }));
  return previewOwnSecrets;
}
