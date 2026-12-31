// The linked Vercel project, through the Vercel CLI (`vercel api`): the link `vercel link` writes, the project's variables' metadata, and the API's answers. `readEnvValue` is the one call that reads a variable's value; the calls that list variables drop each value the moment the response is parsed, and none prints one. For the `stack` commands that audit or change the project's settings; never part of the app's runtime, and it loads nothing but Node's own modules.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  type CommandContext,
  type DoctorCheck,
  type EnvVarMeta,
  type ExecOptions,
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

/** Writes `.vercel/project.json`, the link `linkedProject` reads, and nothing else; `vercel link` also writes a token into `.env.local`. */
export function writeProjectLink(
  cwd: string,
  link: { projectId: string; orgId: string; projectName: string },
): void {
  const { projectId, orgId, projectName } = link;
  const dir = join(cwd, ".vercel");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "project.json"), JSON.stringify({ projectId, orgId, projectName }));
}

/** An API path as a message names it: without its query. */
const endpoint = (path: string) => path.split("?")[0];

/** Runs `vercel api <path>` with `flags` and parses its answer; a failure names the endpoint and exit code, never the response or the input. */
async function callApi(
  ctx: VercelContext,
  path: string,
  flags: string[],
  options?: ExecOptions,
): Promise<unknown> {
  const { stdout, code } = await ctx.exec("vercel", ["api", path, ...flags], options);
  if (code !== 0) {
    throw new Error(
      `vercel api ${endpoint(path)} failed (exit ${code}). Is the Vercel CLI signed in (\`vercel login\`)?`,
    );
  }
  try {
    return JSON.parse(stdout);
  } catch {
    throw new Error(`vercel api ${endpoint(path)} did not answer with JSON.`);
  }
}

/** Runs `vercel api <path>`; a failure names the endpoint and exit code, never the response. */
export async function vercelApi(
  ctx: VercelContext,
  path: string,
): Promise<Record<string, unknown>> {
  return (await callApi(ctx, path, ["--raw"])) as Record<string, unknown>;
}

/** Every item of a list the API gives in pages: with `--paginate` the CLI reads them all and prints one array. */
export async function vercelList(
  ctx: VercelContext,
  path: string,
): Promise<Record<string, unknown>[]> {
  const listed = await callApi(ctx, path, ["--paginate", "--raw"]);
  if (!Array.isArray(listed)) {
    throw new Error(`vercel api ${endpoint(path)} did not answer with a list.`);
  }
  return listed;
}

/** Posts `body` to `path` and resolves to what the API made. The body goes on stdin, because arguments are visible to other programs. */
export async function vercelCreate(
  ctx: VercelContext,
  path: string,
  body: object,
): Promise<Record<string, unknown>> {
  const flags = ["-X", "POST", "--input", "-", "--raw"];
  const created = await callApi(ctx, path, flags, { input: JSON.stringify(body) });
  return created as Record<string, unknown>;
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

/** The API path of the project's variables. */
const envsPath = (project: LinkedProject) =>
  `/v10/projects/${encodeURIComponent(project.id)}/env${project.query}`;

/** The first page of the project's variables, metadata only; `truncated` when the API has more pages. */
export async function listEnvs(
  ctx: VercelContext,
  project: LinkedProject,
): Promise<{ envs: EnvVarMeta[]; truncated: boolean }> {
  const listed = await vercelApi(ctx, envsPath(project));
  const next = (listed.pagination as { next?: unknown } | undefined)?.next;
  return {
    envs: (Array.isArray(listed.envs) ? listed.envs : []).map(envVarMeta),
    truncated: next !== undefined && next !== null,
  };
}

/** Every variable of the project, metadata only. */
export async function allEnvs(ctx: VercelContext, project: LinkedProject): Promise<EnvVarMeta[]> {
  return (await vercelList(ctx, envsPath(project))).map(envVarMeta);
}

/** The value of the project's variable with the id `id`; undefined for one Vercel will not show. */
export async function readEnvValue(
  ctx: VercelContext,
  project: LinkedProject,
  id: string,
): Promise<string | undefined> {
  const path = `/v1/projects/${encodeURIComponent(project.id)}/env/${encodeURIComponent(id)}${project.query}`;
  return nonEmptyString((await vercelApi(ctx, path)).value);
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
