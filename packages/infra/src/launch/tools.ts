import type { LaunchTool } from "@wwchen/stack";
import { nonEmptyString } from "@wwchen/stack/vercel";
import type { Run } from "./run.ts";

/** The tools every launch needs, at the lowest versions known to do all it asks of them. */
export const infraTools: LaunchTool[] = [
  {
    service: "GitHub",
    command: "gh",
    install: "https://cli.github.com",
    // The first whose sign-in takes `--git-protocol`; `repo create` takes `--source` and `--remote` from 2.3.0.
    minimum: "2.6.0",
    // Without the `workflow` scope GitHub refuses a push that holds workflow files, and an app has some.
    signIn: ["auth", "login", "--web", "--git-protocol", "https", "--scopes", "workflow"],
    async account(exec) {
      const args = ["api", "user", "--jq", ".login"];
      const { stdout, code } = await exec("gh", args, { quiet: true });
      return code === 0 ? nonEmptyString(stdout.trim()) : undefined;
    },
  },
  {
    service: "Vercel",
    command: "vercel",
    install: "npm install --global vercel@latest",
    minimum: "69.10.0",
    signIn: ["login"],
    async account(exec) {
      const { stdout, code } = await exec("vercel", ["api", "/v2/user", "--raw"], { quiet: true });
      if (code !== 0) return undefined;
      const { user } = JSON.parse(stdout) as { user?: { username?: unknown } };
      return nonEmptyString(user?.username);
    },
  },
];

/** Whether `version` is `minimum` or later, each part compared as a number. */
const atLeast = (version: string, minimum: string) =>
  version.localeCompare(minimum, "en", { numeric: true }) >= 0;

/** Why a tool cannot be used, with the line that installs it; undefined when it can. */
async function toolProblem(run: Run, tool: LaunchTool): Promise<string | undefined> {
  let stdout: string;
  try {
    ({ stdout } = await run.exec(tool.command, ["--version"], { quiet: true }));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return `${tool.service}'s tool is not installed: ${tool.install}`;
  }
  const version = stdout.match(/\d+\.\d+\.\d+/)?.[0];
  if (!version) {
    return `${tool.service}'s tool did not say its version (\`${tool.command} --version\`): ${tool.install}`;
  }
  return atLeast(version, tool.minimum)
    ? undefined
    : `${tool.service}'s tool is ${version}, older than ${tool.minimum}: ${tool.install}`;
}

/** The account a tool is signed in to, once the owner has signed in where it was not; undefined when it still is not. */
async function signedInAs(run: Run, tool: LaunchTool): Promise<string | undefined> {
  const account = await tool.account(run.exec);
  if (account !== undefined) return account;
  const answer = await run.ask(`${tool.service}: not signed in. Sign in now? [Y/n] `);
  if (answer === undefined || !/^(y|yes)?$/i.test(answer.trim())) return undefined;
  await run.exec(tool.command, tool.signIn, { inherit: true });
  return tool.account(run.exec);
}

/**
 * Whether every tool is there, recent enough and signed in: each service with its account ("GitHub you"), but for one whose tool cannot say whose it is. Undefined when one is not ready, after a line for each that says what to do.
 */
export async function checkTools(run: Run, tools: LaunchTool[]): Promise<string[] | undefined> {
  const problems: string[] = [];
  for (const tool of tools) {
    const problem = await toolProblem(run, tool);
    if (problem) problems.push(problem);
  }
  const accounts: string[] = [];
  if (problems.length === 0) {
    for (const tool of tools) {
      const account = await signedInAs(run, tool);
      if (account === undefined) {
        const command = [tool.command, ...tool.signIn].join(" ");
        problems.push(`${tool.service}: sign in with \`${command}\`.`);
      } else if (account !== "") accounts.push(`${tool.service} ${account}`);
    }
  }
  for (const problem of problems) run.log(problem);
  return problems.length === 0 ? accounts : undefined;
}
