// The linked Vercel project's variables, metadata only, for `stack neon reset-preview --set-vercel`'s guard: each variable's name and the environments it targets, read through the Vercel REST API (`vercel api`) without `decrypt`. A value is dropped the moment the response is parsed, and never printed.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type Cli, CliError } from "./context.ts";

/** One variable's name and targets; nothing else of it is kept. */
export type VercelVariable = { key: string; target: string[] };

const str = (value: unknown): string | undefined =>
  typeof value === "string" && value !== "" ? value : undefined;

/** `.vercel/project.json`, written by `vercel link`. */
function readLink(cli: Pick<Cli, "cwd">): Record<string, unknown> {
  const path = join(cli.cwd, ".vercel", "project.json");
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      throw new CliError("this directory is not linked to a Vercel project: run `vercel link`.");
    }
    throw error;
  }
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw new CliError(`${path} is not valid JSON.`);
  }
}

/** The first page of the linked project's variables, as names and targets; a failure names the endpoint and exit code, never the response. */
export async function linkedProjectVariables(
  cli: Pick<Cli, "cwd" | "exec">,
): Promise<VercelVariable[]> {
  const link = readLink(cli);
  const projectId = str(link.projectId);
  if (!projectId) throw new CliError(".vercel/project.json has no projectId: run `vercel link`.");
  const orgId = str(link.orgId);
  const query = orgId?.startsWith("team_") ? `?teamId=${encodeURIComponent(orgId)}` : "";
  const path = `/v10/projects/${encodeURIComponent(projectId)}/env`;
  const { stdout, code } = await cli.exec("vercel", ["api", `${path}${query}`, "--raw"]);
  if (code !== 0) {
    throw new CliError(
      `vercel api ${path} failed (exit ${code}). Is the Vercel CLI signed in (\`vercel login\`)?`,
    );
  }
  let listed: { envs?: unknown };
  try {
    listed = JSON.parse(stdout) as { envs?: unknown };
  } catch {
    throw new CliError(`vercel api ${path} did not answer with JSON.`);
  }
  return (Array.isArray(listed.envs) ? listed.envs : []).map((raw: unknown) => {
    const r = (raw ?? {}) as Record<string, unknown>;
    const target = Array.isArray(r.target) ? r.target : r.target === undefined ? [] : [r.target];
    return {
      key: String(r.key ?? ""),
      target: target.filter((t): t is string => typeof t === "string"),
    };
  });
}
