// `launch`'s first step: the app's first commit, and the Vercel project its folder is linked to. The commit comes first, so a Git that refuses it stops the run before anything exists at Vercel. Every later step's rule about a live app rests on this step's look, which takes up the project as soon as it knows it.
import { join } from "node:path";
import type { LaunchState, LaunchStep } from "@wwchen/stack";
import {
  linkedProject,
  nonEmptyString,
  readJsonFile,
  vercelApi,
  vercelCreate,
  vercelList,
  writeProjectLink,
} from "@wwchen/stack/vercel";
import { takenName } from "./names.ts";
import { inTeam, type Project, type Run, repositoryOf } from "./run.ts";

/** Where the owner's projects are looked for and made. */
type Account = {
  /** A team's id; undefined for a personal account. */
  team: string | undefined;
  /** What the list says of it: " in Work", or "" when there was no team to choose. */
  within: string;
};

/** What an unlinked folder is to be linked to: a project that exists, or one to create by the name. */
type Target = Account & { name: string; project?: Project };

/** Runs a `git` command that has to work. Its own message is on the screen when it does not. */
async function git(run: Run, args: string[]): Promise<string> {
  const { stdout, code } = await run.exec("git", args);
  if (code !== 0) throw new Error(`git ${args[0]} failed (exit ${code}): what it said is above.`);
  return stdout.trim();
}

/** What a `git` lookup finds; undefined when it finds nothing. */
async function lookUp(run: Run, args: string[]): Promise<string | undefined> {
  const { stdout, code } = await run.exec("git", args, { quiet: true });
  return code === 0 ? stdout.trim() : undefined;
}

const hasCommit = async (run: Run) =>
  (await lookUp(run, ["rev-parse", "--verify", "--quiet", "HEAD"])) !== undefined;

/** The branch that is checked out, which may have no commit yet; undefined when none is. */
const currentBranch = (run: Run) => lookUp(run, ["symbolic-ref", "--quiet", "--short", "HEAD"]);

/** The branch that goes live: the one `origin` calls its main one when that is known, else `main`, else `master`, else the one that is checked out. */
export async function mainBranch(run: Run): Promise<string> {
  const remote = "refs/remotes/origin/";
  const head = await lookUp(run, ["symbolic-ref", "--quiet", `${remote}HEAD`]);
  if (head?.startsWith(remote)) return head.slice(remote.length);
  // A pattern also matches the branches under it: `main` finds `main/old`.
  const usual = ["main", "master"];
  const patterns = usual.map((name) => `refs/heads/${name}`);
  const listed = await git(run, ["for-each-ref", "--format=%(refname:lstrip=2)", ...patterns]);
  const branch =
    usual.find((name) => listed.split("\n").includes(name)) ?? (await currentBranch(run));
  if (!branch) throw new Error("this folder is on no branch, and has no main one.");
  return branch;
}

/** Stops the run unless the folder is the top of a repository. */
async function checkRepository(run: Run): Promise<void> {
  const { stdout, code } = await run.exec("git", ["rev-parse", "--show-prefix"]);
  if (code !== 0) {
    throw new Error(
      "this folder is not in a Git repository: run `git init -b main`, then run this again.",
    );
  }
  const below = stdout.trim().replace(/\/$/, "");
  if (below) {
    throw new Error(
      `this app is in ${below}, a subfolder of its repository, which \`stack launch\` does not take live: docs/runbook.md, §3 has the steps.`,
    );
  }
}

/** Stops the run unless what the folder holds is a commit on the main branch, or is to be its first. */
async function checkCommit(run: Run, committed: boolean): Promise<void> {
  const [main, current] = [await mainBranch(run), await currentBranch(run)];
  if (current !== main) {
    throw new Error(
      `this folder is on ${current ?? "no branch"}, and what goes live is a commit on ${main}: run \`git switch ${main}\`, then run this again.`,
    );
  }
  if (committed && (await git(run, ["status", "--porcelain"])) !== "") {
    throw new Error(
      `this folder has uncommitted changes, and what goes live is a commit on ${main}: commit them, then run this again.`,
    );
  }
}

/** A project as the API gives it. */
function projectOf(found: Record<string, unknown>): Project {
  const [id, name, orgId] = [found.id, found.name, found.accountId].map(nonEmptyString);
  if (!id || !name || !orgId) {
    throw new Error("Vercel's answer about a project lacks its id, its name or its account.");
  }
  return { id, name, orgId };
}

/** The project the folder is linked to; undefined with no link. A link to a project the account cannot see stops the run: taking it for no link would make the app a second project. */
async function linkedTo(run: Run): Promise<Project | undefined> {
  const link = readJsonFile(join(run.cwd, ".vercel", "project.json"));
  if (!link) return undefined;
  const { id, query } = linkedProject(run);
  let found: Record<string, unknown>;
  try {
    found = await vercelApi(run, `/v9/projects/${encodeURIComponent(id)}${query}`);
  } catch {
    const name = nonEmptyString(link.projectName) ?? id;
    throw new Error(
      `this folder is linked to the Vercel project ${name} (.vercel/project.json), and Vercel did not show it to this account. Sign in to the account that has it. Only if that project was deleted, delete .vercel/project.json and run this again.`,
    );
  }
  return projectOf(found);
}

async function chooseAccount(run: Run): Promise<Account> {
  const teams = (await vercelList(run, "/v2/teams")).map(({ id, slug, name }) => ({
    id: String(id),
    slug: String(slug),
    name: String(name),
  }));
  const given = run.options.answers.team !== undefined;
  if (given && teams.length === 0) throw new Error("--team: this Vercel account is in no team");
  if (!given && teams.length < 2) return { team: teams[0]?.id, within: "" };
  const slug = await run.answer({
    question: "Which Vercel team is this app's?",
    option: "team",
    choices: teams.map((team) => ({ value: team.slug, label: team.name })),
  });
  const team = teams.find((t) => t.slug === slug);
  return { team: team?.id, within: ` in ${team?.name}` };
}

/** The "owner/name" at the end of `origin`'s address, whichever way that is spelled; undefined with no `origin`. */
async function originRepository(run: Run): Promise<string | undefined> {
  const address = await lookUp(run, ["remote", "get-url", "origin"]);
  return address?.replace(/\/+$/, "").match(/([^/:]+\/[^/:]+?)(?:\.git)?$/)?.[1];
}

/** The account's projects that `filter`, a query, finds. */
const listProjects = (run: Run, { team }: Account, filter: Record<string, string>) =>
  vercelList(run, `/v9/projects?${new URLSearchParams(filter)}${inTeam(team, "&")}`);

/** The project the owner picks of those `origin` deploys to; undefined when there is none, or none is this app's. The one with a root directory is the repository's Storybook. */
async function chooseDeployed(run: Run, account: Account): Promise<Project | undefined> {
  const repository = await originRepository(run);
  if (!repository) return undefined;
  const repoUrl = `https://github.com/${repository}`;
  // GitHub's names are the same in either case.
  const deployed = (await listProjects(run, account, { repoUrl }))
    .filter(({ link }) => repositoryOf(link)?.toLowerCase() === repository.toLowerCase())
    .filter(({ rootDirectory }) => !nonEmptyString(rootDirectory))
    .map(projectOf);
  if (deployed.length === 0) return undefined;
  const none = { value: "none", label: "None of these" };
  const id = await run.answer({
    question: `${repository} deploys to Vercel already. Which project is this app's?`,
    option: "project",
    choices: [...deployed.map((project) => ({ value: project.id, label: project.name })), none],
  });
  // None of these leaves `--project` open: the name may still have to be asked for.
  if (id === none.value) run.forget("project");
  return deployed.find((project) => project.id === id);
}

/** Finds what an unlinked folder is to be linked to: a project its repository deploys to, before one by the app's name. */
async function chooseTarget(run: Run): Promise<Target> {
  const account = await chooseAccount(run);
  if (run.options.answers.project === undefined) {
    const deployed = await chooseDeployed(run, account);
    if (deployed) return { ...account, name: deployed.name, project: deployed };
  }
  const named = async (wanted: string) =>
    (await listProjects(run, account, { search: wanted })).find(({ name }) => name === wanted);
  const { name, exists } = await takenName(run, {
    option: "project",
    service: "Vercel",
    wanted: run.app.name,
    exists: async (wanted) => (await named(wanted)) !== undefined,
  });
  const found = exists ? await named(name) : undefined;
  return { ...account, name, ...(found && { project: projectOf(found) }) };
}

const createProject = async (run: Run, { name, team }: Target) =>
  projectOf(
    await vercelCreate(run, `/v11/projects${inTeam(team, "?")}`, { name, framework: "nextjs" }),
  );

export function projectStep(run: Run): LaunchStep {
  // Chosen by the first look, so that `do` links what the list said and a second look asks nothing.
  let target: Target | undefined;

  return {
    name: "Vercel project",
    when: "before-settings",

    async look(): Promise<LaunchState> {
      await checkRepository(run);
      const linked = await linkedTo(run);
      if (!linked) target ??= await chooseTarget(run);
      const project = linked ?? target?.project;
      if (project) await run.use(project);

      const committed = await hasCommit(run);
      if (!run.live) await checkCommit(run, committed);
      const work: string[] = [];
      if (!committed && !run.live) work.push("commit these files");
      if (!linked && target) {
        const verb = target.project ? "link this folder to" : "create";
        work.push(`${verb} the Vercel project ${target.name}${target.within}`);
      }
      if (work.length > 0) {
        return {
          is: "todo",
          line: work.join(" and "),
          byHand: "This folder has no Vercel project: docs/runbook.md, §3.",
          // Linking changes nothing at Vercel.
          ...(project && { live: true }),
        };
      }
      return committed
        ? { is: "done", detail: run.project?.name }
        : {
            is: "owner",
            what: "commit this app's files: production has run, and this folder has no commit.",
          };
    },

    async do() {
      if (!run.live && !(await hasCommit(run))) {
        await git(run, ["add", "--all"]);
        await git(run, ["commit", "--message", "chore: start from the template"]);
      }
      if (!target) return undefined;
      const project = target.project ?? (await createProject(run, target));
      writeProjectLink(run.cwd, {
        projectId: project.id,
        orgId: project.orgId,
        projectName: project.name,
      });
      await run.use(project);
      return undefined;
    },
  };
}
