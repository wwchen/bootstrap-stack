// The database's part in `stack launch`: the app's Neon project, its shared `seed` and `preview` branches, and the variables that hold them on Vercel. The package's `./stack` entry loads it only when `launch` runs.
//
// An app that has a database is never given a second one, and a preview never gets production's. No line or error holds a database URL.
import {
  type LaunchOwner,
  type LaunchPart,
  type LaunchRun,
  type LaunchState,
  type LaunchStep,
  type LaunchTool,
  type LaunchVariable,
  type VariableOf,
  VERCEL_TARGET,
  type VercelTarget,
} from "@wwchen/stack";
import { nonEmptyString } from "@wwchen/stack/vercel";
import { dbCli, linkedNeonProject, writeNeonLink } from "./cli/context.ts";
import {
  type Branch,
  branchEnv,
  createBranch,
  defaultBranch,
  listBranches,
  PREVIEW,
  SEED,
} from "./cli/neon.ts";
import {
  createProject,
  type NewProject,
  type Project,
  reading,
  readOrganizations,
  unreadable,
} from "./cli/projects.ts";
import { DATABASE_URL_VARIABLES } from "./doctor.ts";
import type { dbEnv } from "./env.ts";
import { projectChooser, projectNamedBy } from "./launch-project.ts";
import { connectionHostOf, endpointOf, productionHostOf } from "./target.ts";

const { production, preview, development } = VERCEL_TARGET;

const PRODUCTION_HOST = "PRODUCTION_DATABASE_HOST" satisfies VariableOf<typeof dbEnv>;

const NO_DATABASE = "Production has no database: docs/runbook.md §2.";
const SEED_COMMAND = "pnpm exec stack neon seed";
const PREVIEW_COMMAND = "pnpm exec stack neon reset-preview --set-vercel";

const neonTool: LaunchTool = {
  service: "Neon",
  command: "neon",
  install: "npm install --global neonctl@latest",
  minimum: "9.23.0",
  signIn: ["login"],
  // Signed out, any other command may open a browser.
  async account(exec) {
    const { stdout, code } = await exec("neon", ["me", "--output", "json"], { quiet: true });
    if (code !== 0) return undefined;
    const me = await reading("neon me", () => JSON.parse(stdout));
    // The key of an organization names no person.
    return nonEmptyString(me?.login) ?? nonEmptyString(me?.email) ?? "";
  },
};

export async function databaseLaunch(run: LaunchRun): Promise<LaunchPart> {
  const hasUrl = () => DATABASE_URL_VARIABLES.some((name) => run.has(name, production));
  // The host is written first, so a run cut short can leave it alone.
  const hasDatabase = () => hasUrl() || run.has(PRODUCTION_HOST, production);
  const chooser = projectChooser(run, hasDatabase);

  // What the project's look found, which the branches and the values go by: `.neon` is written only after the yes.
  let target: Project | NewProject | undefined;
  let project: Project | undefined;
  // Why the project may not be the one Production's database is in.
  let doubt: string | undefined;
  // What each branch gives the variables, by its project's id and its own: a branch that is cut again has another.
  const envs = new Map<string, Record<string, string>>();

  const cliOf = ({ id }: Project) => dbCli(run, { neonProject: () => id });

  /** The project's production, `seed` and `preview`, and whether `preview` was cut from `seed`. */
  async function readBranches(of: Project) {
    const branches = await reading("neon branches list", () => listBranches(cliOf(of)));
    const main = defaultBranch(branches);
    if (main.name === SEED || main.name === PREVIEW) {
      throw new Error(
        `the Neon project ${of.name} calls its default branch ${main.name}, and that is production: give it another name in the Neon console, then run this again.`,
      );
    }
    const [seed, shared] = [SEED, PREVIEW].map((name) => branches.find((b) => b.name === name));
    return { main, seed, shared, cut: seed !== undefined && shared?.parent_id === seed.id };
  }

  /** `branch`'s variables, each checked to name a host. */
  async function envOf(of: Project, branch: Branch, main: Branch): Promise<Record<string, string>> {
    const key = `${of.id} ${branch.id}`;
    const held = envs.get(key);
    if (held) return held;
    const command = "neon connection-string";
    const env = await reading(command, () => branchEnv(cliOf(of), branch.id, main));
    const urls = DATABASE_URL_VARIABLES.map((name) => env[name] ?? "");
    if (!productionHostOf(env[PRODUCTION_HOST]) || !urls.every(connectionHostOf)) {
      throw unreadable(command);
    }
    envs.set(key, env);
    return env;
  }

  /** Stops the run when an option names something else than the app's project. */
  async function checkOptions({ id, name, orgId, region }: Project): Promise<void> {
    const refuse = (option: string, where = "") => {
      throw new Error(
        `--${option} ${run.option(option)}: this app's Neon project is ${name}${where}. Run this again without the option to go on with that one.`,
      );
    };
    const given = run.option("neon-project");
    if (given !== undefined && given !== id && given !== name) refuse("neon-project");
    if (run.option("neon-org") !== undefined) {
      const org = await chooser.chooseOrganization(await readOrganizations(run));
      if (org.id !== orgId) refuse("neon-org", ", in another organization");
    }
    const wanted = run.option("region");
    if (wanted !== undefined && wanted !== region) refuse("region", `, in ${region}`);
  }

  /** Compares the host Production names with the project's. A live app whose host Vercel does not show gets a note: its owner has nothing to do. */
  async function doubtAbout(of: Project, linked: boolean): Promise<string | undefined> {
    const isSet = run.has(PRODUCTION_HOST, production);
    const value = isSet ? await run.read(PRODUCTION_HOST, production) : undefined;
    if (isSet && value === undefined && run.live) {
      run.note(
        `Not checked: whether Production's database is the Neon project ${of.name}. Vercel does not show Production's ${PRODUCTION_HOST}.`,
      );
      return undefined;
    }
    if (!isSet && !hasUrl()) return undefined;

    const { main } = await readBranches(of);
    const host = (await envOf(of, main, main))[PRODUCTION_HOST] as string;
    const stored = productionHostOf(value);
    if (stored && endpointOf(stored) === endpointOf(host)) return undefined;
    // A value that is no host is not shown: it can be anything.
    let found = stored ? `is ${stored}` : "is not a host";
    if (value === undefined) found = isSet ? "cannot be read" : "is not set";
    const other = linked ? "delete .neon and run this again" : "run this again and name another";
    return `Production's ${PRODUCTION_HOST} ${found}, and the Neon project ${of.name} is at ${host}. If that project is Production's, set ${PRODUCTION_HOST} to its host in Vercel, not as a secret; if not, ${other}.`;
  }

  const projectStep: LaunchStep = {
    name: "Neon project",
    when: "before-settings",

    async look(): Promise<LaunchState> {
      const link = linkedNeonProject(run.cwd);
      doubt = undefined;
      if (!link && run.live && !hasDatabase()) {
        // One found before the app went live is not this app's.
        target = project = undefined;
        return { is: "todo", line: "create its Neon project", byHand: NO_DATABASE };
      }
      if (!link) {
        target = await chooser.choose();
        project = "id" in target ? target : undefined;
      } else if (project?.id !== link.projectId) {
        const otherwise = "if that project was deleted, delete .neon";
        project = await projectNamedBy(run, ".neon", link.projectId, otherwise);
      }
      if (project) {
        await checkOptions(project);
        doubt = await doubtAbout(project, link !== undefined);
      }
      if (doubt && !run.live) throw new Error(doubt);
      if (doubt) return { is: "owner", what: `say which database is Production's. ${doubt}` };
      if (link || !target) return { is: "done", detail: project?.name };
      const { name, region, within } = target;
      return project
        ? {
            is: "todo",
            line: `link this folder to the Neon project ${name}${within}`,
            byHand: "This folder names no Neon project: docs/runbook.md §2.",
            // Linking changes nothing at Neon.
            live: true,
          }
        : {
            is: "todo",
            line: `create the Neon project ${name} (${region})${within}`,
            byHand: NO_DATABASE,
          };
    },

    async do() {
      // A folder its owner linked since the look keeps its link, and the look that follows this checks that project.
      if (!target || linkedNeonProject(run.cwd)) return undefined;
      project = "id" in target ? target : await createProject(run, target);
      writeNeonLink(run.cwd, { projectId: project.id, orgId: project.orgId });
      return undefined;
    },
  };

  /** A `preview` that may be a copy of production is its owner's to replace: that drops what it holds. */
  const strangePreview: LaunchOwner = {
    is: "owner",
    what: `replace Neon's ${PREVIEW} branch, which was not cut from ${SEED} and may hold production's data. This does it, and drops what the branch holds: ${PREVIEW_COMMAND}`,
    pause: true,
  };

  const branchesStep: LaunchStep = {
    name: "seed and preview",
    when: "before-settings",

    async look(): Promise<LaunchState> {
      // The project's step has said what is missing, or in doubt.
      if (doubt || (!project && run.live)) return { is: "done" };
      const found = project && (await readBranches(project));
      if (found?.seed && found.shared && !found.cut) return strangePreview;
      const lacked = [...(found?.seed ? [] : [SEED]), ...(found?.shared ? [] : [PREVIEW])];
      if (lacked.length === 0) return { is: "done", detail: `${SEED}, ${PREVIEW}` };
      const seedFirst = found?.seed ? "" : `${SEED_COMMAND}, then `;
      return {
        is: "todo",
        line: `build its ${lacked.join(" and ")} database${lacked.length > 1 ? "s" : ""}`,
        byHand: `Neon has no ${lacked.join(" and no ")} branch: ${seedFirst}${PREVIEW_COMMAND}.`,
      };
    },

    async do() {
      if (!project) return undefined;
      const cli = cliOf(project);
      const { seed, shared } = await readBranches(project);
      if (!seed) {
        // In a process of its own, because it sets DATABASE_URL in the one it runs in. It finds the project in `.neon`.
        const args = ["exec", "stack", "neon", "seed"];
        const { code } = await run.exec("pnpm", args, { inherit: true });
        if (code !== 0) {
          throw new Error(`${SEED_COMMAND} failed (exit ${code}): what it said is above.`);
        }
      }
      if (!shared) {
        const made = await reading("neon branches create", () => createBranch(cli, PREVIEW, SEED));
        if (!made) throw new Error(`could not create ${PREVIEW} from ${SEED}.`);
      }
      run.note("To work on it here: pnpm exec stack dev-setup, then pnpm dev");
      return undefined;
    },
  };

  /** A variable's value for an environment. Preview has no URL when `preview` is missing or was not cut from `seed`. */
  async function valueFor(name: string, environment: VercelTarget): Promise<string | undefined> {
    if (!project) return undefined;
    // Production may have been given a database since the project's look: the settings step reads Vercel again before it asks for a value.
    const problem = await doubtAbout(project, true);
    if (problem) throw new Error(problem);
    // Looked up each time: the owner may have cut `preview` again since the last look.
    const { main, shared, cut } = await readBranches(project);
    if (name === PRODUCTION_HOST || environment === production) {
      return (await envOf(project, main, main))[name];
    }
    if (!shared || !cut) return undefined;
    const env = await envOf(project, shared, main);
    const endpoints = DATABASE_URL_VARIABLES.map((url) => endpointOf(env[url] as string));
    if (endpoints.includes(endpointOf(env[PRODUCTION_HOST] as string))) {
      throw new Error(
        `Neon's ${PREVIEW} branch answers with production's endpoint, so Preview is given no database.`,
      );
    }
    return env[name];
  }

  const variables: LaunchVariable[] = [
    {
      name: PRODUCTION_HOST,
      environments: [production, preview, development],
      readable: true,
      value: (environment) => valueFor(PRODUCTION_HOST, environment),
    },
    ...DATABASE_URL_VARIABLES.map((name) => ({
      name,
      environments: [production, preview],
      value: (environment: VercelTarget) => valueFor(name, environment),
    })),
  ];

  return { tools: [neonTool], variables, steps: [projectStep, branchesStep] };
}
