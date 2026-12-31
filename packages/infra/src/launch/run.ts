// The `LaunchRun` every step and every package's part works with: what is known of the app and its Vercel project, the owner's answers, and the context's `exec` without another app's ids and keys, with `gh` on github.com.
import { join } from "node:path";
import type {
  CommandContext,
  Env,
  EnvVarMeta,
  ExecResult,
  LaunchQuestion,
  LaunchRun,
  LaunchVariable,
  VercelTarget,
} from "@wwchen/stack";
import {
  allEnvs,
  type LinkedProject,
  nonEmptyString,
  readEnvValue,
  readJsonFile,
  vercelApi,
  vercelList,
} from "@wwchen/stack/vercel";
import type { LaunchSeams } from "./index.ts";
import type { LaunchOptions } from "./options.ts";

/** The app's Vercel project. */
export type Project = {
  id: string;
  name: string;
  orgId: string;
  /** What it deploys from, undefined when it is connected to nothing. "owner/name" only where Vercel gives both, as it does for GitHub; else its word for the host, "gitlab", or "another repository". */
  repository?: string;
};

export type Run = LaunchRun &
  LaunchSeams & {
    options: LaunchOptions;
    project: Project | undefined;
    /** The owner's username, while the project is in their personal account, linked or not, or is looked for there: `exec` gives it to every `vercel api` call, which would go to the team the tool last worked in instead. */
    scope: string | undefined;
    /** Takes up a project, then refreshes. */
    use(project: Project): Promise<void>;
    /** Reads the project, its variables and whether production has run. */
    refresh(): Promise<void>;
    /** The project's `inTeam`. */
    query(joiner: "?" | "&"): string;
    /** Whether the owner has answered a question since the last look at Vercel. An answer can take an hour, in which the app may have gone live or been given a database. */
    waited: boolean;
    /** Drops the kept answer to an option, so that the question that follows from it is asked. */
    forget(option: string): void;
    notes: string[];
    taken: string[];
  };

/** A question nobody is there to answer; its message is the option or variable that would, with the question. */
export class Unanswered extends Error {}

/** One that decides what the rest of the run needs, so that no other need can be named before it is answered. */
export class Undecided extends Unanswered {}

/** The owner ended the run at a question; its message is the one line to print. */
export class Stopped extends Error {}

/** What another app may have left in the shell. Each would point a tool, or a `stack` command, at that app ahead of this folder's own link or the owner's sign-in. */
export const OTHER_APPS_VARIABLES = [
  "VERCEL_ORG_ID",
  "VERCEL_PROJECT_ID",
  "VERCEL_TEAM_ID",
  "NEON_PROJECT_ID",
  "RESEND_API_KEY",
];

export const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

/** `env` for what a run starts: nothing in it points at another app, and `gh` asks github.com, where every repository of `launch`'s is, and not the host the shell names or the only one it is signed in to. */
const envOfRun = (env: Env): Env => ({
  ...Object.fromEntries(
    Object.entries(env).filter(([name]) => !OTHER_APPS_VARIABLES.includes(name)),
  ),
  GH_HOST: "github.com",
});

/** Takes the variables the parts set on Vercel out of `run.env`, once every part is known. In the owner's shell such a value is production's or another app's: `given` answers it, and what a run starts has it only when the call's own `env` does. */
export function withholdVariables(run: Run, variables: LaunchVariable[]): void {
  for (const { name } of variables) delete run.env[name];
}

/** What the app's own Next config exports. */
async function readNextConfig(ctx: CommandContext): Promise<{ basePath?: unknown } | undefined> {
  const file = "next.config.app.ts";
  try {
    return (await ctx.importApp(file)).default as { basePath?: unknown } | undefined;
  } catch (error) {
    throw new Error(
      `${file}, which \`stack launch\` reads for basePath, cannot be loaded: ${messageOf(error)}`,
      { cause: error },
    );
  }
}

/** The app's name, in the lower case and hyphens every service accepts and in words, and the path it is served under. */
async function readApp(ctx: CommandContext): Promise<LaunchRun["app"]> {
  const name = nonEmptyString(readJsonFile(join(ctx.cwd, "package.json"))?.name) ?? "";
  const words = name
    .replace(/^@[^/]*\//, "")
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean);
  if (words.length === 0) {
    throw new Error("package.json has no name: `stack launch` names the app's projects after it.");
  }
  const config = await readNextConfig(ctx);
  return {
    name: words.join("-").toLowerCase(),
    title: words.map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(" "),
    basePath: nonEmptyString(config?.basePath) ?? "",
  };
}

/** "?teamId=…" and "&teamId=…" for a team's id, "" for a personal account's. */
export const inTeam = (accountId: string | undefined, joiner: "?" | "&") =>
  accountId?.startsWith("team_") ? `${joiner}teamId=${encodeURIComponent(accountId)}` : "";

/** The repository a project's `link` names. One this cannot name still counts as a connection, so it is called by its host: nothing may be connected in its place. */
export function repositoryOf(link: unknown): string | undefined {
  if (typeof link !== "object" || link === null) return undefined;
  const { type, ...at } = link as Record<string, unknown>;
  const [org, repo] = [nonEmptyString(at.org), nonEmptyString(at.repo)];
  return org && repo ? `${org}/${repo}` : (nonEmptyString(type) ?? "another repository");
}

/** A deployment to production, as Vercel lists it. */
type Deployment = { uid: string; state: string; inspectorUrl: string };

/** Production's newest deployment, of those in `states` when they are given; undefined when there is none, or no project. */
export async function newestDeployment(
  run: Run,
  states?: readonly string[],
): Promise<Deployment | undefined> {
  if (!run.project) return undefined;
  const filter = states ? `&state=${states.join(",")}` : "";
  const { deployments } = await vercelApi(
    run,
    `/v6/deployments?projectId=${encodeURIComponent(run.project.id)}&target=production${filter}&limit=1${run.query("&")}`,
  );
  // An answer this cannot read must not pass for an app that has never run, whose settings a run may write.
  if (!Array.isArray(deployments)) {
    throw new Error("vercel api /v6/deployments did not answer with a list of deployments.");
  }
  const [newest] = deployments;
  return (
    newest && {
      uid: String(newest.uid),
      state: String(newest.state),
      inspectorUrl: String(newest.inspectorUrl),
    }
  );
}

/** `text` without the sign-in of each web address in it: the one Git keeps for a repository can be a token. */
export const withoutSignIn = (text: string) => text.replace(/(https?:\/\/)[^/\s]*@/gi, "$1");

/** Puts on the screen what a program that failed said, when its call kept that off it. */
export function showSaid(run: Run, { stdout, stderr }: ExecResult): void {
  const said = [stderr, stdout].map((text) => text?.trim()).filter(Boolean);
  if (said.length > 0) run.error(withoutSignIn(said.join("\n")));
}

/** Stops the run, with what the program said on the screen, when `result` is of one that failed. */
export function mustWork(run: Run, name: string, result: ExecResult): void {
  if (result.code === 0) return;
  showSaid(run, result);
  throw new Error(`${name} failed (exit ${result.code}): what it said is above.`);
}

/** A question as it is asked: its choices numbered under it, and what Enter takes in brackets. */
function promptOf({ question, choices, suggested }: LaunchQuestion): string {
  if (!choices) return `  ${question} ${suggested ? `[${suggested}] ` : ""}`;
  const listed = choices.map(({ label }, index) => `    ${index + 1}. ${label}\n`).join("");
  const offered = choices.findIndex(({ value }) => value === suggested) + 1;
  return `  ${question}\n${listed}  Type a number: ${offered ? `[${offered}] ` : ""}`;
}

type Choices = NonNullable<LaunchQuestion["choices"]>;

/** The choices an option can name. */
const nameable = (choices: Choices) => choices.filter(({ value }) => value !== "");

/** The choice an option names, by its value or by a label only it has. */
export function choiceOf(choices: Choices, given: string) {
  const labelled = nameable(choices).filter(({ label }) => label === given);
  return (
    nameable(choices).find(({ value }) => value === given) ??
    (labelled.length === 1 ? labelled[0] : undefined)
  );
}

/** What an option takes: each choice with its value, unless its label says it. */
const valuesOf = (choices: Choices) =>
  nameable(choices)
    .map(({ value, label }) => (label.includes(value) ? label : `${label} (${value})`))
    .join(", ");

/** What a question still needs, on one line: `name`, the question, and what `name` takes when there are choices. */
const needOf = ({ question, choices }: LaunchQuestion, name: string) =>
  `${name}: ${question.replace(/:$/, "")}${choices ? ` One of ${valuesOf(choices)}` : ""}`;

export async function createRun(
  ctx: CommandContext,
  options: LaunchOptions,
  seams: LaunchSeams,
): Promise<Run> {
  const answers = new Map<string, string>();
  let terminal = true;
  let live = false;
  let envs: EnvVarMeta[] = [];

  /** The project as the Vercel reader's calls take it. */
  const linked = ({ id }: Project): LinkedProject => ({ id, query: run.query("?") });
  const projectPath = ({ id }: Project) => `/v9/projects/${encodeURIComponent(id)}`;

  /** The variable that is an environment's own, not one branch's. */
  const variable = (name: string, environment: VercelTarget) =>
    envs.find((v) => v.key === name && v.target.includes(environment) && !v.gitBranch);

  /** What the option or the variable gives, which stops the run when it will not do; undefined when neither gives anything. */
  function answerUpFront(question: LaunchQuestion, name: string): string | undefined {
    const given =
      question.secret === undefined ? options.answers[question.option] : run.given(question.secret);
    if (given === undefined) return undefined;
    const value = question.choices ? choiceOf(question.choices, given)?.value : given;
    const problem =
      value === undefined
        ? `choose one of ${valuesOf(question.choices ?? [])}`
        : question.problem?.(value);
    if (problem) throw new Error(`${name}: ${problem}`);
    return value;
  }

  /** Asks until an answer will do. */
  async function askFor(question: LaunchQuestion, name: string): Promise<string> {
    const { choices, optional, suggested, secret } = question;
    for (;;) {
      const line = await run.ask(promptOf(question), secret ? { hidden: true } : undefined);
      if (line === undefined) {
        if (optional) return "";
        throw new Unanswered(needOf(question, name));
      }
      const typed = line.trim();
      if (typed === "" && !suggested) {
        if (optional) return "";
        continue;
      }
      const picked = choices ? choices[Number(typed) - 1]?.value : typed;
      const value = typed === "" ? suggested : picked;
      const problem =
        value === undefined
          ? `type a number from 1 to ${choices?.length}`
          : question.problem?.(value);
      if (value !== undefined && !problem) return value;
      run.log(`  ${problem}`);
    }
  }

  const run: Run = {
    ...ctx,
    ...seams,
    options,
    app: await readApp(ctx),
    env: envOfRun(ctx.env),
    project: undefined,
    scope: undefined,
    waited: false,
    notes: [],
    taken: [],
    get live() {
      return live;
    },

    exec(command, args, opts) {
      const scoped = run.scope !== undefined && command === "vercel" && args[0] === "api";
      return ctx.exec(command, scoped ? [...args, "--scope", String(run.scope)] : args, {
        ...opts,
        env: envOfRun(opts?.env ?? run.env),
      });
    },

    async ask(question, opts) {
      if (!terminal) return undefined;
      let line: string | undefined;
      try {
        line = await ctx.ask(question, opts);
      } catch (error) {
        throw new Stopped(messageOf(error));
      }
      terminal = line !== undefined;
      run.waited ||= terminal;
      return line;
    },

    async use(project) {
      run.project = project;
      await run.refresh();
    },

    async refresh() {
      const { project } = run;
      if (!project) return;
      const found = await vercelApi(run, projectPath(project) + run.query("?"));
      const variables = await allEnvs(run, linked(project));
      const ran = await newestDeployment(run, ["READY"]);
      run.project = {
        ...project,
        name: nonEmptyString(found.name) ?? project.name,
        repository: repositoryOf(found.link),
      };
      envs = variables;
      live = ran !== undefined;
    },

    query: (joiner) => inTeam(run.project?.orgId, joiner),

    // The rule Vercel's own VERCEL_PROJECT_PRODUCTION_URL follows, of the domains Vercel serves the project at: at one it has not verified, another account's app may be what answers.
    async address() {
      const { project } = run;
      if (!project) return undefined;
      const domains = await vercelList(run, `${projectPath(project)}/domains${run.query("?")}`);
      const names = domains
        .filter((d) => d.verified !== false)
        .filter((d) => !d.redirect && !d.gitBranch && !d.customEnvironmentId)
        .map((d) => String(d.name))
        .sort((a, b) => a.length - b.length);
      const name = names.find((n) => !n.endsWith(".vercel.app")) ?? names[0];
      return name && `https://${name}`;
    },

    has: (name, environment) => variable(name, environment) !== undefined,

    async read(name, environment) {
      const found = variable(name, environment);
      if (!run.project || !found) return undefined;
      return readEnvValue(run, linked(run.project), found.id);
    },

    given(name) {
      const value = ctx.env[name]?.trim();
      if (!value) return undefined;
      if (!run.taken.includes(name)) run.taken.push(name);
      return value;
    },

    unused(name) {
      if (run.taken.includes(name)) run.taken.splice(run.taken.indexOf(name), 1);
    },

    option: (name) => options.answers[name],

    async answer(question) {
      const name = question.secret ?? `--${question.option}`;
      const answer =
        answers.get(name) ?? answerUpFront(question, name) ?? (await askFor(question, name));
      answers.set(name, answer);
      return answer;
    },

    forget(option) {
      answers.delete(`--${option}`);
    },

    // A step looks more than once a run.
    note(text) {
      if (!run.notes.includes(text)) run.notes.push(text);
    },
  };
  return run;
}
