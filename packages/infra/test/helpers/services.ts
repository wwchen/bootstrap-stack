// The services `stack launch` reaches, as one fake that keeps state: a service is a table of the calls it answers, each in the shape the real tool gave against a stand-in server. What a `stack` command that it starts in a process of its own does is a table too. `git` is the real program, in the test's folder, for what stays there.
import { execFile, execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";
import type { CommandContext, Env, ExecOptions, ExecResult } from "@wwchen/stack";
import { linkedProject, readJsonFile } from "@wwchen/stack/vercel";
import { onTestFinished } from "vitest";
import { HAS_ADMIN, madeFirstAdmin } from "../../../auth/src/commands/users.ts";
import { type Call, fakeTerminal } from "./context.ts";

type Answer = { stdout: string; stderr?: string; code: number };
/** What a call says: its pattern's named groups, and the account its `--scope` names. */
type At = Partial<Record<string, string>>;
/** A service's calls: the arguments of each, joined by spaces and without `--scope`, and its answer, from what the call says, what came on stdin and the program's environment. The first that answers does. */
type Answers = [args: RegExp, answer: (at: At, input?: string, env?: Env) => Answer | undefined][];
/** Adds a line to `changes`, once `state` holds the change. */
type Change = (line: string) => void;

export type VercelProject = {
  id: string;
  name: string;
  /** The team it is in, or the user of a personal account. */
  accountId: string;
  framework: string | null;
  rootDirectory: string | null;
  link?: { type: string; org: string; repo: string };
  domains: {
    name: string;
    /** Vercel serves the project at a domain only once it is. */
    verified: boolean;
    redirect: string | null;
    gitBranch: string | null;
    customEnvironmentId: string | null;
  }[];
  /** `value` is kept for a test to read; the list of variables does not give it. */
  envs: {
    id: string;
    key: string;
    type: string;
    target: string[];
    gitBranch?: string;
    value?: string;
  }[];
};

export type Deployment = {
  uid: string;
  url: string;
  state: string;
  inspectorUrl: string;
  projectId: string;
  target: string | null;
};

/** A repository on GitHub, by "owner/name": a bare one in `folder`. */
export type Repository = { name: string; private: boolean; folder: string };

/** A branch of a Neon project, with what its database holds. */
export type NeonBranch = {
  id: string;
  name: string;
  default: boolean;
  parent_id?: string;
  /** How many migrations a build has applied; undefined until one has. */
  migrations?: number;
  /** The emails of the app's admins. */
  admins: string[];
};

export type NeonProject = {
  id: string;
  name: string;
  org_id: string;
  region_id: string;
  branches: NeonBranch[];
};

/** A domain in Resend. */
export type MailDomain = { id: string; name: string; status: "not_started" | "verified" };

export type State = {
  /** GitHub's repositories. */
  repositories: Repository[];
  /** What `gh` writes when GitHub gives it no answer, a lost connection for one; undefined while it does. */
  githubFails: string | undefined;
  /** The form `gh` gives the addresses of the repositories it creates, a setting of its own. */
  ghProtocol: "https" | "ssh";
  /** Whether Vercel's GitHub app was given the repositories. */
  vercelSeesRepository: boolean;
  /** The owner's Vercel account. One of the "northstar" version has no personal account to work in, only teams. */
  user: { id: string; username: string; version: "northstar" | null };
  teams: { id: string; slug: string; name: string | null }[];
  /** Vercel's projects. */
  projects: VercelProject[];
  /** Vercel's deployments, the newest last. */
  deployments: Deployment[];
  /** The files of each deploy from a folder, by their paths. */
  uploads: string[][];
  /** Neon's organizations. */
  organizations: { id: string; name: string }[];
  neonProjects: NeonProject[];
  /** Whether production's database answers. */
  databaseDown: boolean;
  mailDomains: MailDomain[];
  /** Resend's keys; `token` is given once, to the call that makes one. */
  mailKeys: { id: string; name: string; token: string }[];
};

export type ServiceOptions = {
  /** The folder `git` runs in. */
  cwd?: string;
  /** What a person types, one line a question; without it there is no terminal. */
  typed?: string[];
  /** One team, `Mine`, by default. */
  teams?: State["teams"];
  /** The owner has a personal account at Vercel beside the teams. */
  personal?: true;
  /** Vercel projects that are there from the start, in the first team unless `accountId` says otherwise; production has run in a `live` one. The GitHub repository one is connected to is there too, with `main`. */
  projects?: (Partial<VercelProject> & { name: string; live?: true })[];
  /** GitHub repositories that are there from the start; each is private and has `main` alone unless it says otherwise. */
  repositories?: { name: string; branches?: string[]; private?: boolean }[];
  /** Neon projects that are there from the start. The first of `branches` is production, and each of the others was cut from the one before it. */
  neonProjects?: { name: string; branches: string[] }[];
  /** Domains that Resend has verified. */
  mailDomains?: string[];
};

/** Git without this machine's settings, with an identity, and with no way to reach another repository: there is no protocol of the name it may use. */
const gitEnv = {
  PATH: process.env.PATH,
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_ALLOW_PROTOCOL: "none",
  GIT_AUTHOR_NAME: "You",
  GIT_AUTHOR_EMAIL: "you@example.com",
  GIT_COMMITTER_NAME: "You",
  GIT_COMMITTER_EMAIL: "you@example.com",
};

/** Runs `git` in `cwd` for a test's own use, with what `env` says to Git beyond the above, and gives its output without the last line break. */
export const gitWith = (env: Env | undefined, cwd: string, ...args: string[]) =>
  execFileSync("git", args, {
    cwd,
    env: { ...env, ...gitEnv },
    encoding: "utf8",
    stdio: "pipe",
  }).trimEnd();

export const git = (cwd: string, ...args: string[]) => gitWith(undefined, cwd, ...args);

/** Git's own options that take a value of their own. */
const VALUED = ["-c", "-C", "--git-dir", "--work-tree", "--namespace"];
const REMOTE = ["push", "fetch", "pull", "ls-remote", "clone", "submodule"];
const REMOTE_OF_REMOTE = ["update", "show", "prune", "set-head"];

/** A `git` command without Git's own options before it. */
function commandOf(args: string[]): string[] {
  let at = 0;
  while (args[at]?.startsWith("-")) at += VALUED.includes(args[at] as string) ? 2 : 1;
  return args.slice(at);
}

/** Whether a `git` command reaches a remote. */
function reachesRemote(args: string[]): boolean {
  const [command = "", first = ""] = commandOf(args);
  return REMOTE.includes(command) || (command === "remote" && REMOTE_OF_REMOTE.includes(first));
}

/** Runs `git` in `cwd` as `exec` does, with what `env` says to Git beyond that; `protocol` is the one it may use to reach another repository. */
const execGit = (cwd: string, args: string[], env?: Env, protocol = gitEnv.GIT_ALLOW_PROTOCOL) =>
  new Promise<Answer>((resolve, reject) => {
    const given = { ...env, ...gitEnv, GIT_ALLOW_PROTOCOL: protocol };
    execFile("git", args, { cwd, env: given }, (error, stdout, stderr) => {
      if (error && typeof error.code !== "number") reject(error);
      else resolve({ stdout, stderr, code: Number(error?.code ?? 0) });
    });
  });

/** What `exec` hands back: nothing the tool writes when it inherits the terminal, and what it writes about itself only when it is quiet. */
function handedBack({ stderr, ...rest }: Answer, options?: ExecOptions): ExecResult {
  if (options?.inherit) return { stdout: "", code: rest.code };
  return options?.quiet && stderr !== undefined ? { ...rest, stderr } : rest;
}

/** The files the CLI uploads from `folder`, as Git lists them. */
const filesUnder = (folder: string) =>
  readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => !entry.isDirectory())
    .map((entry) => relative(folder, join(entry.parentPath, entry.name)).split(sep))
    .filter(([top = ""]) => top !== ".git" && top !== ".vercel")
    .map((path) => path.join("/"))
    .sort();

const text = (stdout: string): Answer => ({ stdout: `${stdout}\n`, code: 0 });
const json = (value: unknown): Answer => ({ stdout: JSON.stringify(value), code: 0 });
const refused: Answer = { stdout: "", code: 1 };
/** A refusal with what the tool writes about it. */
const failed = (stderr: string, code = 1): Answer => ({ stdout: "", stderr: `${stderr}\n`, code });
/** The names Vercel's CLI takes for ones a browser is given, which it will not store as secrets. */
const PUBLIC_NAME =
  /^(NEXT_PUBLIC|VUE_APP|REACT_APP|GATSBY|GRIDSOME|NUXT_PUBLIC|STORYBOOK|VITE|PUBLIC|EXPO_PUBLIC|NG_APP|REDWOOD_ENV)_/;
/** The CLI's answer to a call that does not say which of several accounts it is about. */
const missingScope: Answer = { stdout: '{"reason":"missing_scope"}', code: 1 };

/** The "owner/name" of an address on GitHub, in the forms Git and Vercel's tool take; undefined for any other. */
const nameOnGitHub = (address: string) =>
  address.match(
    /^(?:https:\/\/(?:[^/]*@)?|ssh:\/\/git@|git@)github\.com[:/]([^/]+\/[^/]+?)(?:\.git)?\/?$/,
  )?.[1];

/** GitHub's names are the same in either case. */
const repositoryIn = (state: State, name: string | undefined) =>
  state.repositories.find((there) => there.name.toLowerCase() === name?.toLowerCase());

const branchesOf = ({ folder }: Repository) =>
  git(folder, "for-each-ref", "--format=%(refname:lstrip=2)", "refs/heads")
    .split("\n")
    .filter(Boolean);

/** A bare repository in a temp folder that is gone when the test ends, with a commit on each of `branches`. */
function repository(name: string, branches: string[], hidden = true): Repository {
  const folder = mkdtempSync(join(tmpdir(), "github-"));
  onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
  git(folder, "init", "--quiet", "--bare", "--initial-branch", "main");
  if (branches.length > 0) {
    const tree = git(folder, "hash-object", "-w", "-t", "tree", "/dev/null");
    const commit = git(folder, "commit-tree", tree, "-m", "chore: start");
    for (const branch of branches) git(folder, "update-ref", `refs/heads/${branch}`, commit);
  }
  return { name, private: hidden, folder };
}

/**
 * Runs a `git push` or `git ls-remote` of `origin` in `cwd` over the repository its GitHub address names; undefined for any other command, and for an `origin` that is not on GitHub. Git takes that one address for the bare repository's folder, and may use no protocol but that of a path, so it can reach nothing else.
 */
async function reachGitHub(
  state: State,
  cwd: string,
  args: string[],
  env?: Env,
): Promise<Answer | undefined> {
  const [command = "", ...rest] = commandOf(args);
  const remote = rest.find((arg) => !arg.startsWith("-"));
  if (!["push", "ls-remote"].includes(command) || remote !== "origin") return undefined;
  // Git reads from the first address, and pushes to every one.
  const way = command === "push" ? ["--push", "--all"] : [];
  const asked = await execGit(cwd, ["remote", "get-url", ...way, "origin"], env);
  const address = asked.stdout.trim();
  const name = nameOnGitHub(address);
  if (!name) return undefined;
  // With no helper to give it a sign-in, Git asks for one, and nobody answers.
  if (address.startsWith("https:") && !args.join(" ").includes("!gh auth git-credential")) {
    return failed("fatal: could not read Username for 'https://github.com'", 128);
  }
  const there = repositoryIn(state, name);
  if (!there) {
    return failed(`remote: Repository not found.\nfatal: repository '${address}' not found`, 128);
  }
  const instead = ["-c", `url.${there.folder}.insteadOf=${address}`];
  return execGit(cwd, [...instead, ...args], env, "file");
}

/** The answer of `gh api` about a repository there is not. */
const notFound: Answer = {
  stdout: '{"message":"Not Found","status":"404"}',
  stderr: "gh: Not Found (HTTP 404)\n",
  code: 1,
};

function gh(state: State, change: Change, cwd?: string): Answers {
  /** An answer about one repository. */
  const about =
    (answer: (repository: Repository) => Answer): Answers[number][1] =>
    ({ name }) => {
      if (state.githubFails) return failed(state.githubFails);
      const found = repositoryIn(state, name);
      return found ? answer(found) : notFound;
    };

  return [
    [/^--version$/, () => text("gh version 2.89.0 (2026-03-26)")],
    [/^api user --jq \.login$/, () => text("you")],
    [
      /^api repos\/(?<name>[^/\s]+\/[^/\s]+)$/,
      about(({ name, private: hidden }) => json({ full_name: name, private: hidden })),
    ],
    [
      /^api repos\/(?<name>[^/\s]+\/[^/\s]+)\/branches$/,
      about((found) => json(branchesOf(found).map((name) => ({ name })))),
    ],
    [
      /^repo create (?<name>[^/\s]+\/[^/\s]+) --private --source \. --remote origin$/,
      ({ name = "" }) => {
        if (!cwd) throw new Error("gh repo create, in a test that gives services() no folder");
        if (repositoryIn(state, name)) {
          return failed("GraphQL: Name already exists on this account (createRepository)");
        }
        state.repositories.push(repository(name, []));
        const start = state.ghProtocol === "ssh" ? "git@github.com:" : "https://github.com/";
        change(`github repository ${name}`);
        git(cwd, "remote", "add", "origin", `${start}${name}.git`);
        return text(`https://github.com/${name}`);
      },
    ],
  ];
}

/** A Vercel project with what one that was just made has. */
const vercelProject = (
  state: State,
  given: Partial<VercelProject> & { name: string },
): VercelProject => ({
  id: `prj_${state.projects.length + 1}`,
  accountId: state.teams[0]?.id ?? state.user.id,
  framework: "nextjs",
  rootDirectory: null,
  domains: [
    {
      name: `${given.name}.vercel.app`,
      verified: true,
      redirect: null,
      gitBranch: null,
      customEnvironmentId: null,
    },
  ],
  envs: [],
  ...given,
});

function vercel(state: State, change: Change, secrets: string[], cwd?: string): Answers {
  const { user } = state;
  const personal = user.version === "northstar" ? [] : [user.id];

  /**
   * The account a call is about, or the refusal. The call has to say it when there is more than one, in a linked folder as well: `vercel api` does not read the link, and goes to the team the CLI last worked in.
   */
  function accountOf({ query, scope }: At): string | Answer {
    const team = new URLSearchParams(query).get("teamId");
    if (team) return state.teams.some(({ id }) => id === team) ? team : refused;
    if (scope) return user.id;
    const [only, other] = [...personal, ...state.teams.map(({ id }) => id)];
    return only && !other ? only : missingScope;
  }
  /** An answer from the projects of the account a call is about. */
  const within =
    (
      answer: (projects: VercelProject[], query: URLSearchParams, at: At, input: string) => Answer,
    ): Answers[number][1] =>
    (at, input = "") => {
      const account = accountOf(at);
      if (typeof account !== "string") return account;
      const projects = state.projects.filter((project) => project.accountId === account);
      return answer(projects, new URLSearchParams(at.query), at, input);
    };
  /** An answer about one project, which is refused when the account has no such project. */
  const about = (answer: (project: VercelProject) => Answer) =>
    within((projects, _, { id }) => {
      const project = projects.find((p) => p.id === id);
      return project ? answer(project) : refused;
    });
  /** What the API says of a project; it has no `link` when it is connected to nothing. */
  const shown = ({ domains: _domains, envs: _envs, ...project }: VercelProject) => project;
  const addressOf = ({ link }: VercelProject) =>
    link && `https://github.com/${link.org}/${link.repo}`.toLowerCase();

  return [
    [/^--version$/, () => text("69.10.0")],
    [
      /^api /,
      ({ scope }) =>
        scope && (scope !== user.username || personal.length === 0) ? refused : undefined,
    ],
    [/^api \/v2\/user --raw$/, () => json({ user })],
    [/^api \/v2\/teams --paginate --raw$/, () => json(state.teams)],
    [
      /^api \/v9\/projects(?<query>\?\S+) --paginate --raw$/,
      within((projects, asked) => {
        const [search, repoUrl] = [asked.get("search"), asked.get("repoUrl")];
        const found = projects
          .filter((project) => search === null || project.name.includes(search))
          .filter((project) => repoUrl === null || addressOf(project) === repoUrl.toLowerCase());
        return json(found.map(shown));
      }),
    ],
    [
      /^api \/v9\/projects\/(?<id>[^/?\s]+)(?<query>\?\S+)? --raw$/,
      about((project) => json(shown(project))),
    ],
    [
      /^api \/v11\/projects(?<query>\?\S+)? -X POST --input - --raw$/,
      within((projects, _, at, input) => {
        const { name, framework = null } = JSON.parse(input) as Pick<VercelProject, "name"> &
          Partial<Pick<VercelProject, "framework">>;
        if (projects.some((project) => project.name === name)) return refused;
        const accountId = accountOf(at) as string;
        const project = vercelProject(state, { name, framework, accountId });
        state.projects.push(project);
        change(`vercel project ${name}`);
        return json(shown(project));
      }),
    ],
    [
      /^api \/v9\/projects\/(?<id>[^/?\s]+)\/domains(?<query>\?\S+)? --paginate --raw$/,
      about(({ domains }) => json(domains)),
    ],
    [
      /^api \/v10\/projects\/(?<id>[^/?\s]+)\/env(?<query>\?\S+)? --paginate --raw$/,
      about(({ envs }) => json(envs.map(({ value: _value, ...meta }) => meta))),
    ],
    [
      /^api \/v10\/projects\/(?<id>[^/?\s]+)\/env(?<query>\?\S+)? --raw$/,
      about(({ envs }) =>
        json({
          envs: envs.map(({ value: _value, ...meta }) => meta),
          pagination: { count: envs.length, next: null },
        }),
      ),
    ],
    [
      /^api \/v1\/projects\/(?<id>[^/?\s]+)\/env\/(?<env>[^/?\s]+)(?<query>\?\S+)? --raw$/,
      (at, input) =>
        about(({ envs }) => {
          const found = envs.find(({ id }) => id === at.env);
          if (!found) return refused;
          const { value, ...meta } = found;
          return json(found.type === "sensitive" ? meta : { ...meta, value });
        })(at, input),
    ],
    [
      /^env add (?<name>\S+) --environment (?<target>production|preview|development) (?<stored>--sensitive|--no-sensitive) --yes$/,
      ({ name = "", target = "", stored }, input) => {
        if (!cwd) throw new Error("vercel env add, in a test that gives services() no folder");
        if (!input) throw new Error(`an empty value for ${name}`);
        // It follows the folder's link.
        const { id } = linkedProject({ cwd });
        const project = state.projects.find((p) => p.id === id);
        const there = project?.envs.some(
          (v) => v.key === name && v.target.includes(target) && !v.gitBranch,
        );
        const type = stored === "--sensitive" ? "sensitive" : "encrypted";
        const prefix = name.match(PUBLIC_NAME)?.[0];
        if (prefix && type === "sensitive") {
          return failed(
            `Error: \`${prefix}\` exposes this value to anyone visiting your site, so \`${name}\` cannot be a Secret`,
            2,
          );
        }
        if (!project) return refused;
        if (there) {
          return failed(
            `Error: A variable with the name \`${name}\` already exists for ${target}.`,
          );
        }
        secrets.push(input);
        const env = { id: `env_${project.envs.length + 1}`, key: name, type, target: [target] };
        project.envs.push({ ...env, value: input });
        change(`vercel env add ${name} ${target}`);
        return { ...text(""), stderr: `Added Environment Variable ${name}\n` };
      },
    ],
    [
      /^deploy --prod --yes --cwd (?<folder>\S+)$/,
      ({ folder = "" }) => {
        // Without a link the real tool would make a project of the folder's name.
        if (!existsSync(join(folder, ".vercel", "project.json"))) {
          return failed("Error: this folder is linked to no project.");
        }
        const { id } = linkedProject({ cwd: folder });
        const project = state.projects.find((p) => p.id === id);
        if (!project) return refused;
        if (!migrate(state, project, folder)) {
          return failed("Error: Production deployment with no DATABASE_URL");
        }
        const deployed = production(state, project);
        state.uploads.push(filesUnder(folder));
        state.deployments.push(deployed);
        change(`vercel deploy ${project.name}`);
        return { ...text(`https://${deployed.url}`), stderr: "Building\nCompleting\n" };
      },
    ],
    [
      /^git connect(?: (?<address>\S+))? --yes$/,
      ({ address }) => {
        if (!cwd) throw new Error("vercel git connect, in a test that gives services() no folder");
        const { id } = linkedProject({ cwd });
        const project = state.projects.find((p) => p.id === id);
        if (!project) return refused;
        const remotes = git(cwd, "remote").split("\n").filter(Boolean);
        // It asks which of them, and nobody can answer: `--yes` does not.
        if (!address && remotes.length > 1) return failed("> Found multiple remote URLs.");
        const given = address ?? git(cwd, "remote", "get-url", String(remotes[0]));
        const name = nameOnGitHub(given);
        const [org, repo] = name?.split("/") ?? [];
        if (!org || !repo) {
          return failed(`✗ Failed to parse URL "${given}". Please ensure the URL is valid.`);
        }
        if (project.link?.org === org && project.link.repo === repo) {
          return failed(`> ${name} is already connected to your project.`);
        }
        // Another connection goes first, whether or not this one can be made.
        project.link = undefined;
        if (!state.vercelSeesRepository || !repositoryIn(state, name)) {
          return failed(`✗ Couldn't find Git repository https://github.com/${name}.`);
        }
        project.link = { type: "github", org, repo };
        change(`vercel connect ${name}`);
        return { ...text(""), stderr: "> Connected\n" };
      },
    ],
    [
      /^api \/v6\/deployments(?<query>\?\S+&limit=1(?!\d)\S*) --raw$/,
      within((projects, asked) => {
        const [target, states] = [asked.get("target"), asked.get("state")?.split(",")];
        const project = projects.find((p) => p.id === asked.get("projectId"));
        if (!project) return refused;
        const newest = state.deployments
          .filter((d) => d.projectId === project.id && (target === null || d.target === target))
          .filter((d) => !states || states.includes(d.state))
          .slice(-1)
          .map(({ uid, url, state, inspectorUrl }) => ({ uid, url, state, inspectorUrl }));
        return json({ deployments: newest, pagination: { count: newest.length, next: null } });
      }),
    ],
  ];
}

const neonPassword = ({ id }: NeonProject) => `npg_password_of_${id}`;

/** Where a branch's database is, as Neon calls it. */
const neonHost = ({ region_id }: NeonProject, { id }: NeonBranch, pooled = false) =>
  `ep-${id}${pooled ? "-pooler" : ""}.${region_id.replace("aws-", "")}.aws.neon.tech`;

/** A branch's connection string, as Neon gives it. */
const neonUrl = (project: NeonProject, branch: NeonBranch, pooled: boolean) =>
  `postgresql://owner:${neonPassword(project)}@${neonHost(project, branch, pooled)}/neondb?sslmode=require`;

/** The branch whose pooled address `url` is. */
const branchAt = (state: State, url: string | undefined) =>
  state.neonProjects
    .flatMap((project) => project.branches.map((branch) => ({ project, branch })))
    .find(({ project, branch }) => neonUrl(project, branch, true) === url)?.branch;

/** Applies the migrations in `folder` to the database Production's variables name, as a build does; false when there are some and Production has no database. */
function migrate(state: State, project: VercelProject, folder: string): boolean {
  const journal = readJsonFile(join(folder, "drizzle", "meta", "_journal.json"));
  if (!journal) return true;
  const url = project.envs.find(
    ({ key, target }) => key === "DATABASE_URL" && target.includes("production"),
  )?.value;
  const branch = branchAt(state, url);
  if (branch) branch.migrations = (journal.entries as unknown[]).length;
  return branch !== undefined;
}

/** Cuts a branch, from `parent` when it is given; the first of a project is production. */
function neonBranch({ id, branches }: NeonProject, name: string, parent?: NeonBranch): NeonBranch {
  const branch: NeonBranch = {
    id: `br-${id}-${branches.length + 1}`,
    name,
    default: branches.length === 0,
    ...(parent && { parent_id: parent.id }),
    admins: [],
  };
  branches.push(branch);
  return branch;
}

/** Makes a project, each of its branches after the first cut from the one before it. */
function neonProject(
  state: State,
  name: string,
  branches: string[],
  { org_id = state.organizations[0]?.id ?? "", region_id = "aws-us-east-1" }: At = {},
): NeonProject {
  const id = `p-${state.neonProjects.length + 1}`;
  const project: NeonProject = { id, name, org_id, region_id, branches: [] };
  for (const branch of branches) neonBranch(project, branch, project.branches.at(-1));
  state.neonProjects.push(project);
  return project;
}

function neon(state: State, change: Change, secrets: string[]): Answers {
  /** What the tool says of a project. */
  const shown = ({ branches: _branches, ...project }: NeonProject) => project;
  const shownBranch = ({ id, name, default: main, parent_id }: NeonBranch) => ({
    id,
    name,
    default: main,
    parent_id,
  });
  const handOut = (project: NeonProject, branch: NeonBranch, pooled: boolean) => {
    const url = neonUrl(project, branch, pooled);
    secrets.push(url, neonPassword(project));
    return url;
  };
  /** An answer about the project a call names. */
  const about =
    (answer: (project: NeonProject, at: At) => Answer): Answers[number][1] =>
    (at) => {
      const project = state.neonProjects.find(({ id }) => id === at.id);
      return project ? answer(project, at) : failed("ERROR: project not found");
    };

  return [
    [/^--version$/, () => text("9.23.0")],
    [/^me --output json$/, () => json({ login: "you", email: "you@example.com" })],
    [/^orgs list --output json$/, () => json(state.organizations)],
    [
      /^projects list --org-id (?<org>\S+) --output json$/,
      ({ org }) => json(state.neonProjects.filter(({ org_id }) => org_id === org).map(shown)),
    ],
    [/^projects get (?<id>\S+) --output json$/, about((project) => json(shown(project)))],
    [
      // It makes a second project of a name that is taken.
      /^projects create --name (?<name>\S+) --region-id (?<region_id>\S+) --org-id (?<org_id>\S+) --no-secrets --output json$/,
      ({ name = "", ...at }) => {
        const project = neonProject(state, name, ["main"], at);
        change(`neon project ${name}`);
        return json({ project: shown(project) });
      },
    ],
    [
      /^branches list --output json --project-id (?<id>\S+)$/,
      about(({ branches }) => json(branches.map(shownBranch))),
    ],
    [
      /^branches create --name (?<name>\S+) --parent (?<parent>\S+) --output json --project-id (?<id>\S+)$/,
      about((project, { name = "", parent }) => {
        const from = project.branches.find((branch) => branch.name === parent);
        if (!from) return failed("ERROR: parent branch not found");
        const branch = neonBranch(project, name, from);
        change(`neon branch ${name}`);
        return json({
          branch: shownBranch(branch),
          endpoints: [{ id: `ep-${branch.id}`, host: neonHost(project, branch) }],
          connection_uris: [{ connection_uri: handOut(project, branch, false) }],
        });
      }),
    ],
    [
      /^connection-string (?<branch>\S+)(?<pooled> --pooled)? --project-id (?<id>\S+)$/,
      about((project, { branch: id, pooled }) => {
        const branch = project.branches.find((there) => there.id === id);
        return branch
          ? text(handOut(project, branch, pooled !== undefined))
          : failed("ERROR: branch not found");
      }),
    ],
  ];
}

/** The records Resend wants of a domain. */
const recordsOf = ({ name, status }: MailDomain) =>
  [
    { record: "DKIM", type: "TXT", name: `resend._domainkey.${name}`, value: "p=MIGf" },
    { record: "SPF", type: "TXT", name: `send.${name}`, value: "v=spf1 ~all" },
  ].map((record) => ({ ...record, ttl: "Auto", status }));

function resend(state: State, change: Change, secrets: string[]): Answers {
  const shown = (domain: MailDomain) => ({
    ...domain,
    region: "us-east-1",
    capabilities: { sending: "enabled", receiving: "disabled" },
  });
  const listed = (data: object[]) => json({ object: "list", has_more: false, data });
  const about =
    (answer: (domain: MailDomain) => Answer): Answers[number][1] =>
    ({ id }) => {
      const domain = state.mailDomains.find((there) => there.id === id);
      return domain ? answer(domain) : refused;
    };

  return [
    [/^--version$/, () => text("2.36.0")],
    [/^domains list --limit (1|100) --json$/, () => listed(state.mailDomains.map(shown))],
    [
      /^domains create --name (?<name>\S+) --json$/,
      ({ name = "" }) => {
        if (state.mailDomains.some((there) => there.name === name)) return refused;
        const id = `d-${state.mailDomains.length + 1}`;
        const domain: MailDomain = { id, name, status: "not_started" };
        state.mailDomains.push(domain);
        change(`resend domain ${name}`);
        return json({ ...shown(domain), records: recordsOf(domain) });
      },
    ],
    [
      /^domains get (?<id>\S+) --json$/,
      about((domain) => json({ ...shown(domain), records: recordsOf(domain) })),
    ],
    // It asks Resend to look at the records again, and changes nothing.
    [/^domains verify (?<id>\S+) --json$/, about(({ id }) => json({ object: "domain", id }))],
    [
      /^api-keys list --limit 100 --json$/,
      () => listed(state.mailKeys.map(({ token: _token, ...key }) => key)),
    ],
    [
      // It makes a second key of a name that is taken.
      /^api-keys create --name (?<name>.+) --permission sending_access --domain-id (?<id>\S+) --json$/,
      (at) =>
        about(() => {
          const { name = "" } = at;
          const id = `k-${state.mailKeys.length + 1}`;
          const token = `re_token_of_${id}`;
          state.mailKeys.push({ id, name, token });
          secrets.push(token);
          change(`resend key ${name}`);
          return json({ id, token });
        })(at),
    ],
  ];
}

/** The `stack` commands `launch` starts in a process of their own, each as what it changes. */
function stackChildren(state: State, change: Change, cwd?: string): Answers {
  /** Production's database, when `env` reaches it past the app's guard, a build has made its tables and it answers. Without that the real command reaches another database, or fails. */
  function productionIn(env: Env | undefined): NeonBranch | undefined {
    if (env?.ALLOW_REMOTE_DATABASE !== "1" || state.databaseDown) return undefined;
    const branch = branchAt(state, env.DATABASE_URL);
    return branch?.default && branch.migrations !== undefined ? branch : undefined;
  }
  // The app's own modules may print while they load.
  const says = (line: string) => text(`loaded the app\n${line}`);
  const noDatabase = failed("production's database cannot be reached");

  return [
    [
      /^exec stack neon seed$/,
      (_, __, env) => {
        if (!cwd) throw new Error("stack neon seed, in a test that gives services() no folder");
        const id = readJsonFile(join(cwd, ".neon"))?.projectId;
        // It deletes branches, so it does not choose between two projects.
        if (env?.NEON_PROJECT_ID && env.NEON_PROJECT_ID !== id) return failed("two Neon projects");
        const project = state.neonProjects.find((there) => there.id === id);
        // The real one would make this one again, and refuses while another was cut from it.
        if (!project || project.branches.some(({ name }) => name === "seed")) return refused;
        const main = project.branches.find((branch) => branch.default);
        neonBranch(project, "seed", main);
        change("neon branch seed");
        return text("[seed] seed is ready");
      },
    ],
    [
      /^exec stack user:first-admin --check$/,
      (_, __, env) => {
        const branch = productionIn(env);
        return branch ? says(branch.admins.length > 0 ? "yes" : "no") : noDatabase;
      },
    ],
    [
      /^exec stack user:first-admin (?<email>[^\s-]\S*)$/,
      ({ email = "" }, _, env) => {
        const branch = productionIn(env);
        if (!branch) return noDatabase;
        if (branch.admins.length > 0) return says(HAS_ADMIN);
        branch.admins.push(email);
        change(`neon admin ${email}`);
        return says(madeFirstAdmin(email));
      },
    ],
  ];
}

/** The next deployment to production, which serves `project`. */
const production = (state: State, project: VercelProject): Deployment => ({
  uid: `dpl_${state.deployments.length + 1}`,
  url: `${project.name}-abc123.vercel.app`,
  state: "READY",
  inspectorUrl: `https://vercel.com/acme/${project.name}/${project.id}`,
  projectId: project.id,
  target: "production",
});

/**
 * The services and the owner's terminal. `changes` has a line for each thing changed at a service, and `secrets` every value a service handed out or was given as a secret. `cutAfter(n)` ends the run by throwing right after the nth change; `cutAfter()` lets it go on. `goLive(name)` has production run for a Vercel project by another hand than the run's. A call no table has throws, so a call no test expects fails.
 */
export function services(opts: ServiceOptions = {}) {
  const state: State = {
    repositories: [],
    githubFails: undefined,
    ghProtocol: "https",
    vercelSeesRepository: true,
    user: { id: "user_1", username: "acme", version: opts.personal ? null : "northstar" },
    teams: opts.teams ?? [{ id: "team_1", slug: "mine", name: "Mine" }],
    projects: [],
    deployments: [],
    uploads: [],
    organizations: [{ id: "org-1", name: "Mine" }],
    neonProjects: [],
    databaseDown: false,
    mailDomains: (opts.mailDomains ?? []).map((name, index) => ({
      id: `d-${index + 1}`,
      name,
      status: "verified",
    })),
    mailKeys: [],
  };
  for (const { live, ...given } of opts.projects ?? []) {
    const project = vercelProject(state, given);
    state.projects.push(project);
    if (live) state.deployments.push(production(state, project));
  }
  const connected = state.projects.flatMap(({ link }) =>
    link?.type === "github" ? [{ name: `${link.org}/${link.repo}` }] : [],
  );
  const repositories: ServiceOptions["repositories"] = [...(opts.repositories ?? []), ...connected];
  for (const { name, branches = ["main"], private: hidden } of repositories) {
    if (!repositoryIn(state, name)) state.repositories.push(repository(name, branches, hidden));
  }
  for (const { name, branches } of opts.neonProjects ?? []) neonProject(state, name, branches);

  const calls: Call[] = [];
  const changes: string[] = [];
  const secrets: string[] = [];
  let cut: number | undefined;
  const change: Change = (line) => {
    changes.push(line);
    if (changes.length === cut) throw new Error(`cut short after "${line}"`);
  };
  const tools: Record<string, Answers> = {
    gh: gh(state, change, opts.cwd),
    vercel: vercel(state, change, secrets, opts.cwd),
    neon: neon(state, change, secrets),
    resend: resend(state, change, secrets),
    pnpm: stackChildren(state, change, opts.cwd),
  };

  const exec: CommandContext["exec"] = async (command, args, options) => {
    calls.push({ command, args, options });
    if (command === "git") {
      if (!opts.cwd) throw new Error("git, in a test that gives services() no folder");
      if (!reachesRemote(args)) {
        return handedBack(await execGit(opts.cwd, args, options?.env), options);
      }
      const reached = await reachGitHub(state, opts.cwd, args, options?.env);
      if (reached) {
        const pushed = reached.code === 0 && commandOf(args)[0] === "push";
        if (pushed) change(`github push ${args.at(-1)}`);
        return handedBack(reached, options);
      }
    }
    const [given = "", scope] = args.join(" ").split(" --scope ");
    for (const [pattern, answer] of tools[command] ?? []) {
      const match = given.match(pattern);
      const answered = match && answer({ ...match.groups, scope }, options?.input, options?.env);
      if (answered) return handedBack(answered, options);
    }
    throw new Error(`a call no test expects: ${command} ${args.join(" ")}`);
  };

  return {
    exec,
    ...fakeTerminal(opts.typed),
    state,
    calls,
    changes,
    secrets,
    cutAfter(n?: number) {
      cut = n;
    },
    goLive(name: string) {
      const project = state.projects.find((there) => there.name === name);
      if (!project) throw new Error(`no Vercel project ${name}`);
      state.deployments.push(production(state, project));
    },
  };
}
