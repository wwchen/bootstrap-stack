// `stack launch` — takes an app to a live URL: checks the tools, asks every composed package for its part, runs the steps after one yes, and checks that the site answers. Until production has run it does what is missing; after that it changes nothing the app runs on, and names what is missing. Safe to run again at any point.
import { BUILTIN_PACKAGE, type CommandContext, type LaunchPart } from "@wwchen/stack";
import { check } from "./check.ts";
import { deployStep } from "./deploy.ts";
import { type LaunchOptions, parseOptions } from "./options.ts";
import { projectStep } from "./project.ts";
import { repositoryStep } from "./repository.ts";
import { createRun, messageOf, type Run, withholdVariables } from "./run.ts";
import { settingsStep } from "./settings.ts";
import { inset, orderSteps, runSteps } from "./steps.ts";
import { checkTools, infraTools } from "./tools.ts";

/** What `launch` does outside `exec`, so a test can replace it. */
export type LaunchSeams = { fetch: typeof fetch; wait(ms: number): Promise<void> };

/** The file messages point at, the packages' among them, and where it is: an app's folder does not have it. */
const RUNBOOK = "docs/runbook.md";
const RUNBOOK_AT = `${RUNBOOK} is at https://github.com/wwchen/bootstrap-stack/blob/main/${RUNBOOK}`;

const processSeams: LaunchSeams = {
  fetch: (input, init) => fetch(input, init),
  wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

/** Says what the check found and, when it passed, where the app is, and that it is not finished when something is left; resolves to whether the check passed. */
async function sayLive(run: Run, finished: boolean): Promise<boolean> {
  try {
    const { ok, lines } = await check(run);
    for (const line of lines) run.log(line);
    if (ok) {
      const address = `${await run.address()}${run.app.basePath}`;
      run.log(`Live: ${address}${finished ? "" : ", but not finished."}`);
    }
    return ok;
  } catch (error) {
    // What the run leaves is still to be said.
    run.log(`Not checked: ${messageOf(error)}`);
    return false;
  }
}

/** What the run ends by saying, and its exit code. A run that stopped has not come to the check. */
async function ending(
  run: Run,
  { stopped, left }: { stopped: boolean; left: string[] },
): Promise<number> {
  const finished = left.length === 0;
  const live = !stopped && (await sayLive(run, finished));
  if (!finished) {
    run.log("");
    run.log("Still to do:");
    for (const item of left) run.log(inset("  ", item));
  }
  for (const note of run.notes) run.log(note);
  return live && finished ? 0 : 1;
}

async function takeLive(ctx: CommandContext, args: string[], seams: LaunchSeams): Promise<number> {
  let options: LaunchOptions;
  try {
    options = parseOptions(args);
  } catch (error) {
    ctx.error(messageOf(error));
    return 2;
  }
  const run = await createRun(ctx, options, seams);
  const parts: LaunchPart[] = [];
  for (const pkg of ctx.packages) {
    if (pkg.launch) parts.push(await pkg.launch(run));
  }
  const variables = parts.flatMap((part) => part.variables ?? []);
  withholdVariables(run, variables);

  const tools = [...infraTools, ...parts.flatMap((part) => part.tools ?? [])];
  const commands = tools.map((tool) => tool.command);
  const accounts = await checkTools(
    run,
    tools.filter((tool, index) => commands.indexOf(tool.command) === index),
  );
  if (!accounts) return 1;
  const packages = ctx.packages
    .filter((pkg) => pkg.name !== BUILTIN_PACKAGE)
    .map((pkg) => pkg.name.replace("@wwchen/stack-", ""));
  run.log(`${run.app.name}: ${packages.join(", ")}`);
  run.log(`Signed in: ${accounts.join(", ")}`);

  const steps = orderSteps(
    parts.flatMap((part) => part.steps ?? []),
    {
      project: projectStep(run),
      settings: settingsStep(run, variables),
      deploy: deployStep(run),
      repository: repositoryStep(run),
    },
  );
  return ending(run, await runSteps(run, steps));
}

/** Runs `launch`, and ends with where the runbook is when anything on the screen named it. */
export async function launch(
  ctx: CommandContext,
  args: string[],
  seams: LaunchSeams = processSeams,
): Promise<number> {
  let named = false;
  const see = (text: string) => {
    named ||= text.includes(RUNBOOK);
  };
  const seen: CommandContext = {
    ...ctx,
    log(text) {
      see(text);
      ctx.log(text);
    },
    error(text) {
      see(text);
      ctx.error(text);
    },
    ask(question, options) {
      see(question);
      return ctx.ask(question, options);
    },
  };
  let code: number;
  try {
    code = await takeLive(seen, args, seams);
  } catch (error) {
    // The CLI prints its message after this.
    see(messageOf(error));
    throw named ? new Error(`${messageOf(error)}\n${RUNBOOK_AT}`, { cause: error }) : error;
  }
  if (named) ctx.log(RUNBOOK_AT);
  return code;
}
