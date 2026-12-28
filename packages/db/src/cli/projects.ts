// The signed-in account's Neon organizations and projects, through the Neon CLI, which `stack launch` finds an app's project among or makes it in. The tool says on the screen why it failed. An answer of its that cannot be read is named and never repeated, because it can hold a password.
import type { CommandContext } from "@wwchen/stack";
import { nonEmptyString } from "@wwchen/stack/vercel";

type NeonContext = Pick<CommandContext, "exec">;

export type Organization = { id: string; name: string };

export type Project = Organization & {
  orgId?: string;
  region?: string;
  /** What a line says after its name: " in Work", or "" when that goes without saying. */
  within: string;
};

/** A project to create. */
export type NewProject = { name: string; orgId: string; region: string; within: string };

/** The error of an answer that cannot be read, which repeats nothing of it. */
export const unreadable = (command: string) =>
  new Error(`${command} gave an answer that cannot be read.`);

/** What `read` makes of an answer of `command`. The parsers' own errors quote what they were given, so none gets out. */
export async function reading<T>(command: string, read: () => T | Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof TypeError) throw unreadable(command);
    throw error;
  }
}

/** Runs a `neon` command, and gives its JSON and the name a message has for it. */
async function neonJson(ctx: NeonContext, args: string[]) {
  const command = `neon ${args.slice(0, 2).join(" ")}`;
  const { stdout, code } = await ctx.exec("neon", [...args, "--output", "json"]);
  if (code !== 0) throw new Error(`${command} failed (exit ${code}): what it said is above.`);
  return { command, answer: await reading(command, (): unknown => JSON.parse(stdout)) };
}

/** What `command` says of a project, or of an organization, with what is known of it besides. */
function projectOf(
  command: string,
  found: unknown,
  known: { orgId?: string; within: string } = { within: "" },
): Project {
  const fields = (found ?? {}) as Record<string, unknown>;
  const [id, name, orgId, region] = [fields.id, fields.name, fields.org_id, fields.region_id].map(
    nonEmptyString,
  );
  if (!id || !name) throw unreadable(command);
  return { id, name, region, orgId: orgId ?? known.orgId, within: known.within };
}

/** A list a `neon` command gives. One that cannot be read must not pass for an empty one. */
async function neonList(ctx: NeonContext, args: string[], known?: Parameters<typeof projectOf>[2]) {
  const { command, answer } = await neonJson(ctx, args);
  if (!Array.isArray(answer)) throw unreadable(command);
  return answer.map((found) => projectOf(command, found, known));
}

export const readOrganizations = (ctx: NeonContext): Promise<Organization[]> =>
  neonList(ctx, ["orgs", "list"]);

/** An organization's projects. */
export const readProjects = (
  ctx: NeonContext,
  { id: orgId }: Organization,
  within: string,
): Promise<Project[]> => neonList(ctx, ["projects", "list", "--org-id", orgId], { orgId, within });

/** The project of an id. It throws when the account cannot see it. */
export async function readProject(ctx: NeonContext, id: string): Promise<Project> {
  const { command, answer } = await neonJson(ctx, ["projects", "get", id]);
  return projectOf(command, answer);
}

/** Creates a project, a second one when the name is taken. `--no-secrets` keeps its password out of the answer. */
export async function createProject(ctx: NeonContext, project: NewProject): Promise<Project> {
  const { name, orgId, region } = project;
  const options = ["--name", name, "--region-id", region, "--org-id", orgId, "--no-secrets"];
  const { command, answer } = await neonJson(ctx, ["projects", "create", ...options]);
  return projectOf(command, (answer as { project?: unknown } | null)?.project, project);
}
