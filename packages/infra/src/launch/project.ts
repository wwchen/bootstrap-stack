// `launch`'s first step: the app's first commit, and the Vercel project its folder is linked to. The commit comes first, so a Git that refuses it stops the run before anything exists at Vercel. Every later step's rule about a live app rests on this step's look, which takes up the project as soon as it knows it.
import { existsSync } from "node:fs";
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
import {
  choiceOf,
  inTeam,
  type Project,
  type Run,
  repositoryOf,
  Unanswered,
  Undecided,
} from "./run.ts";

/** The root directory of a repository's Storybook project, whose files `@wwchen/stack-fe` puts there. */
const STORYBOOK = "storybook-deploy";

/** Where projects can be: a team, or the owner's personal account. */
type Account = {
  id: string;
  /** What `--team` takes: a team's slug, or the owner's username. */
  value: string;
  label: string;
  /** What the list and the questions say of a project in it: " in Work", or "" when it is the only one. */
  within: string;
};

/** What an unlinked folder is to be linked to, in `account`: a project that exists, or one to create by the name. */
type Target = { account: Account; name: string; project?: Project };

/** Runs a `git` command that has to work. Its own message is on the screen when it does not. */
async function git(run: Run, args: string[]): Promise<string> {
  const { stdout, code } = await run.exec("git", args);
  if (code !== 0) throw new Error(`git ${args[0]} failed (exit ${code}): what it said is above.`);
  return stdout.trim();
}

/** What a `git` lookup finds; undefined when it finds nothing. */
export async function lookUp(run: Run, args: string[]): Promise<string | undefined> {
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

/** The owner's Vercel account; `personal` when projects can be in it, beside or without a team. Accounts of the "northstar" version have teams alone. */
async function readOwner(run: Run): Promise<{ id: string; username: string; personal: boolean }> {
  const { user } = (await vercelApi(run, "/v2/user")) as { user?: Record<string, unknown> };
  const [id, username] = [user?.id, user?.username].map(nonEmptyString);
  if (!id || !username) throw new Error("Vercel's answer about the account lacks its username.");
  return { id, username, personal: user?.version !== "northstar" };
}

/** Every account the owner's projects can be in. Two teams of one name have their slugs in their labels. */
async function readAccounts(run: Run): Promise<Account[]> {
  const { id, username, personal } = await readOwner(run);
  const teams = (await vercelList(run, "/v2/teams")).map((team) => {
    const slug = String(team.slug);
    return { id: String(team.id), value: slug, label: nonEmptyString(team.name) ?? slug };
  });
  const alike = (label: string) => teams.filter((team) => team.label === label).length > 1;
  const accounts = [
    ...(personal ? [{ id, value: username, label: `your personal account (${username})` }] : []),
    ...teams.map((team) =>
      alike(team.label) ? { ...team, label: `${team.label} (${team.value})` } : team,
    ),
  ];
  const several = accounts.length > 1;
  return accounts.map((account) => ({ ...account, within: several ? ` in ${account.label}` : "" }));
}

/** The project the folder is linked to; undefined with no link. A link to a project the account cannot see stops the run: taking it for no link would make the app a second project. */
async function linkedTo(run: Run): Promise<Project | undefined> {
  const path = join(run.cwd, ".vercel", "project.json");
  if (!existsSync(path)) return undefined;
  const link = readJsonFile(path);
  if (!nonEmptyString(link?.projectId)) {
    throw new Error(
      ".vercel/project.json names no Vercel project: run `vercel link` if this app has one, or delete the file if it has none, then run this again.",
    );
  }
  const { id, query } = linkedProject(run);
  // The link says whose the project is, whichever account was looked in before.
  run.scope = undefined;
  if (query === "") {
    const owner = await readOwner(run);
    if (owner.personal) run.scope = owner.username;
  }
  let found: Record<string, unknown>;
  try {
    found = await vercelApi(run, `/v9/projects/${encodeURIComponent(id)}${query}`);
  } catch {
    const name = nonEmptyString(link?.projectName) ?? id;
    throw new Error(
      `this folder is linked to the Vercel project ${name} (.vercel/project.json), and Vercel did not show it to this account. Sign in to the account that has it. Only if that project was deleted, delete .vercel/project.json and run this again.`,
    );
  }
  return projectOf(found);
}

/** Stops the run when `--project` or `--team` names something else than what the folder is linked to, which is the app's one claim. */
async function checkOptions(run: Run, linked: Project): Promise<void> {
  const { project, team } = run.options.answers;
  const refuse = (option: string, name: string) => {
    throw new Error(
      `${option}: this folder is linked to the Vercel project ${name} (.vercel/project.json). Run this again without the option to go on with that one.`,
    );
  };
  const isNamed = project === undefined || project === linked.name;
  if (isNamed && team === undefined) return;
  const accounts = await readAccounts(run);
  const account = accounts.find(({ id }) => id === linked.orgId);
  if (!isNamed) {
    const own = account?.within ?? "";
    // The run that linked the folder may have been given the project as a question offers it, with more in brackets.
    const isOffered = (within: string) =>
      project === linked.name + within || project.startsWith(`${linked.name}${within} (`);
    if (!isOffered(own)) refuse(`--project ${project}`, linked.name);
    // One account's name can begin another's, "Acme" and "Acme (staging)": the text names the longest it has.
    if (accounts.some(({ within }) => within.length > own.length && isOffered(within))) {
      refuse(`--project ${project}`, linked.name + own);
    }
  }
  if (team === undefined) return;
  if (!account || choiceOf(accounts, team)?.value !== account.value) {
    refuse(`--team ${team}`, `${linked.name} in ${account?.label ?? linked.orgId}`);
  }
}

/** The account the app is to be in: asked when there is more than one. */
async function chooseAccount(run: Run, accounts: Account[]): Promise<Account> {
  if (accounts.length === 0) {
    throw new Error("this Vercel account has no team, and no project can be made without one.");
  }
  const question = "Which Vercel account is this app's?";
  const value =
    accounts.length > 1 || run.options.answers.team !== undefined
      ? await run.answer({ question, option: "team", choices: accounts })
      : accounts[0]?.value;
  return accounts.find((account) => account.value === value) as Account;
}

/** Takes the run's `vercel api` calls to `account`. A team's say whose they are in their query. */
function workIn(run: Run, { id, value }: Account): void {
  run.scope = inTeam(id, "?") ? undefined : value;
}

/** `origin`'s address, which can hold a sign-in; undefined with no `origin`. */
export const originAddress = (run: Run) => lookUp(run, ["remote", "get-url", "origin"]);

/** The "owner/name" at the end of a repository's address, whichever way that is spelled. */
export const repositoryAt = (address: string) =>
  address.replace(/\/+$/, "").match(/([^/:]+\/[^/:]+?)(?:\.git)?$/)?.[1];

/** The account's projects that `filter`, a query, finds. */
const listProjects = (run: Run, { id }: Account, filter: Record<string, string>) =>
  vercelList(run, `/v9/projects?${new URLSearchParams(filter)}${inTeam(id, "&")}`);

/** A project the app's repository deploys to. */
type Deployed = {
  account: Account;
  project: Project;
  /** The project's name, with its account's when there is more than one, which tells two of one name apart. */
  value: string;
  /** That, and what else sets it apart. */
  label: string;
};

/** The account's projects that `repository` deploys to: every one Vercel gives but the repository's Storybook, whatever its folder and whatever it calls the repository. Leaving one out would make the app a second project. */
async function deployedIn(run: Run, account: Account, repository: string): Promise<Deployed[]> {
  workIn(run, account);
  try {
    const listed = await listProjects(run, account, {
      repoUrl: `https://github.com/${repository}`,
    });
    return listed
      .filter(({ rootDirectory }) => rootDirectory !== STORYBOOK)
      .map((found) => {
        const project = projectOf(found);
        const folder = nonEmptyString(found.rootDirectory);
        // GitHub's names are the same in either case.
        const other = repositoryOf(found.link);
        const elsewhere = other && other.toLowerCase() !== repository.toLowerCase();
        const about = [folder && `in ${folder}`, elsewhere && `connected to ${other}`]
          .filter(Boolean)
          .join(", ");
        const value = project.name + account.within;
        return { account, project, value, label: about ? `${value} (${about})` : value };
      });
  } finally {
    run.scope = undefined;
  }
}

/** The owner's answer to which project that Vercel has is this app's. Left open, it decides what else the run needs: a live app has its sender, its database and its admin already. */
async function decided<T>(answer: Promise<T>): Promise<T> {
  try {
    return await answer;
  } catch (error) {
    throw error instanceof Unanswered ? new Undecided(error.message) : error;
  }
}

/** The project the owner names or picks of those `repository` deploys to; undefined when none is this app's. So another is made for such a repository only when a person says so. */
async function pickDeployed(
  run: Run,
  repository: string,
  deployed: Deployed[],
): Promise<Deployed | undefined> {
  const given = run.options.answers.project;
  if (given !== undefined) {
    const [named, another] = deployed.filter(({ project, value, label }) =>
      [project.name, value, label].includes(given),
    );
    if (named && !another) return named;
    const labels = deployed.map(({ label }) => label).join(", ");
    throw new Error(
      named
        ? `--project ${given}: ${repository} deploys to more than one project of that name: ${labels}. Say which with --team.`
        : `--project ${given}: ${repository} deploys to Vercel already, to ${labels}. Name one of its projects, or leave --project out and choose "None of these" at the terminal.`,
    );
  }
  const answer = await decided(
    run.answer({
      question: `${repository} deploys to Vercel already. Which project is this app's?`,
      option: "project",
      choices: [
        ...deployed.map(({ value, label }) => ({ value, label })),
        { value: "", label: "None of these" },
      ],
    }),
  );
  const picked = deployed.find(({ value }) => value === answer);
  // None of these leaves `--project` open: the name may still have to be asked for.
  if (!picked) run.forget("project");
  return picked;
}

/** The project the owner says of those `origin` deploys to, and the accounts that did not answer, with why. Looked for in `known`, the account the app is to be in when that is known without asking, and in every other when it has none: an app that is live in one account is not to have a second project in another. */
async function chooseDeployed(
  run: Run,
  accounts: Account[],
  known: Account | undefined,
): Promise<{ picked?: Deployed; silent: Map<Account, unknown> }> {
  const silent = new Map<Account, unknown>();
  const address = await originAddress(run);
  const repository = address && repositoryAt(address);
  if (!repository) return { silent };

  const deployed = known ? await deployedIn(run, known, repository) : [];
  const others = deployed.length > 0 ? [] : accounts.filter((account) => account !== known);
  for (const account of others) {
    try {
      deployed.push(...(await deployedIn(run, account, repository)));
    } catch (error) {
      silent.set(account, error);
      // Said here, and not at the end: after the yes the app may have a second project.
      run.log(
        `Not checked: whether ${repository} deploys to Vercel in ${account.label} already. That account did not answer.`,
      );
    }
  }
  if (deployed.length === 0) return { silent };
  return { picked: await pickDeployed(run, repository, deployed), silent };
}

/** Finds what an unlinked folder is to be linked to: a project its repository deploys to, before one by the app's name in the account its owner says. */
async function chooseTarget(run: Run): Promise<Target> {
  const accounts = await readAccounts(run);
  const asks = accounts.length > 1 && run.options.answers.team === undefined;
  const known = asks ? undefined : await chooseAccount(run, accounts);
  const { picked, silent } = await chooseDeployed(run, accounts, known);
  if (picked) {
    const { account, project } = picked;
    return { account, name: project.name, project };
  }

  const account = known ?? (await chooseAccount(run, accounts));
  if (silent.has(account)) throw silent.get(account);
  workIn(run, account);
  const named = async (wanted: string) =>
    (await listProjects(run, account, { search: wanted })).find(({ name }) => name === wanted);
  const { name, exists } = await decided(
    takenName(run, {
      option: "project",
      service: "Vercel",
      wanted: run.app.name,
      exists: async (wanted) => (await named(wanted)) !== undefined,
    }),
  );
  const taken = exists ? await named(name) : undefined;
  return { account, name, ...(taken && { project: projectOf(taken) }) };
}

const createProject = async (run: Run, { name, account }: Target) =>
  projectOf(
    await vercelCreate(run, `/v11/projects${inTeam(account.id, "?")}`, {
      name,
      framework: "nextjs",
    }),
  );

export function projectStep(run: Run): LaunchStep {
  // Chosen by the first look, so that `do` links what the list said and a second look asks nothing.
  let target: Target | undefined;
  /** The project the last look found the folder linked to. */
  let linked: Project | undefined;

  return {
    name: "Vercel project",
    when: "before-settings",

    async look(): Promise<LaunchState> {
      await checkRepository(run);
      linked = await linkedTo(run);
      if (!linked) {
        target ??= await chooseTarget(run);
        workIn(run, target.account);
      }
      // One its owner picked in this run can be in another account than `--team` names.
      else if (linked.id !== target?.project?.id) await checkOptions(run, linked);
      const project = linked ?? target?.project;
      if (project) await run.use(project);

      const committed = await hasCommit(run);
      if (!run.live) await checkCommit(run, committed);
      const work: string[] = [];
      if (!committed && !run.live) work.push("commit these files");
      if (!linked && target) {
        const verb = target.project ? "link this folder to" : "create";
        work.push(`${verb} the Vercel project ${target.name}${target.account.within}`);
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
      if (linked || !target) return undefined;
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
