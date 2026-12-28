// The services `stack launch` reaches, as one fake that keeps state: a service is a table of the calls it answers, each in the shape the real tool gave against a stand-in server. `git` is the real program, in the test's folder, for what stays there.
import { execFile, execFileSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";
import type { CommandContext, Env, ExecOptions, ExecResult } from "@wwchen/stack";
import { linkedProject } from "@wwchen/stack/vercel";
import { type Call, fakeTerminal } from "./context.ts";

type Answer = { stdout: string; stderr?: string; code: number };
/** What a call says: its pattern's named groups, and the account its `--scope` names. */
type At = Partial<Record<string, string>>;
/** A service's calls: the arguments of each, joined by spaces and without `--scope`, and its answer, from what the call says and what came on stdin. The first that answers does. */
type Answers = [args: RegExp, answer: (at: At, input?: string) => Answer | undefined][];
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

export type State = {
  /** The owner's Vercel account. One of the "northstar" version has no personal account to work in, only teams. */
  user: { id: string; username: string; version: "northstar" | null };
  teams: { id: string; slug: string; name: string | null }[];
  /** Vercel's projects. */
  projects: VercelProject[];
  /** Vercel's deployments, the newest last. */
  deployments: Deployment[];
  /** The files of each deploy from a folder, by their paths. */
  uploads: string[][];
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
  /** Vercel projects that are there from the start, in the first team unless `accountId` says otherwise; production has run in a `live` one. */
  projects?: (Partial<VercelProject> & { name: string; live?: true })[];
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

/** Whether a `git` command reaches a remote, whichever of Git's own options come before it. */
function reachesRemote(args: string[]): boolean {
  let at = 0;
  while (args[at]?.startsWith("-")) at += VALUED.includes(args[at] as string) ? 2 : 1;
  const [command = "", first = ""] = args.slice(at);
  return REMOTE.includes(command) || (command === "remote" && REMOTE_OF_REMOTE.includes(first));
}

/** Runs `git` in `cwd` as `exec` does, with what `env` says to Git beyond that. */
const execGit = (cwd: string, args: string[], env?: Env) =>
  new Promise<Answer>((resolve, reject) => {
    execFile("git", args, { cwd, env: { ...env, ...gitEnv } }, (error, stdout, stderr) => {
      if (error && typeof error.code !== "number") reject(error);
      else resolve({ stdout, stderr, code: Number(error?.code ?? 0) });
    });
  });

/** What `exec` hands back: what the tool writes about itself only when it is quiet. */
function handedBack({ stderr, ...rest }: Answer, options?: ExecOptions): ExecResult {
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

function gh(): Answers {
  return [
    [/^--version$/, () => text("gh version 2.89.0 (2026-03-26)")],
    [/^api user --jq \.login$/, () => text("you")],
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
        const deployed = production(state, project);
        state.uploads.push(filesUnder(folder));
        state.deployments.push(deployed);
        change(`vercel deploy ${project.name}`);
        return { ...text(`https://${deployed.url}`), stderr: "Building\nCompleting\n" };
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
 * The services and the owner's terminal. `changes` has a line for each thing changed at a service, and `secrets` every value a service handed out or was given as a secret. `cutAfter(n)` ends the run by throwing right after the nth change; `cutAfter()` lets it go on. A call no table has throws, so a call no test expects fails.
 */
export function services(opts: ServiceOptions = {}) {
  const state: State = {
    user: { id: "user_1", username: "acme", version: opts.personal ? null : "northstar" },
    teams: opts.teams ?? [{ id: "team_1", slug: "mine", name: "Mine" }],
    projects: [],
    deployments: [],
    uploads: [],
  };
  for (const { live, ...given } of opts.projects ?? []) {
    const project = vercelProject(state, given);
    state.projects.push(project);
    if (live) state.deployments.push(production(state, project));
  }

  const calls: Call[] = [];
  const changes: string[] = [];
  const secrets: string[] = [];
  let cut: number | undefined;
  const change: Change = (line) => {
    changes.push(line);
    if (changes.length === cut) throw new Error(`cut short after "${line}"`);
  };
  const tools: Record<string, Answers> = {
    gh: gh(),
    vercel: vercel(state, change, secrets, opts.cwd),
  };

  const exec: CommandContext["exec"] = async (command, args, options) => {
    calls.push({ command, args, options });
    if (command === "git") {
      if (!opts.cwd) throw new Error("git, in a test that gives services() no folder");
      if (!reachesRemote(args)) {
        return handedBack(await execGit(opts.cwd, args, options?.env), options);
      }
    }
    const [given = "", scope] = args.join(" ").split(" --scope ");
    for (const [pattern, answer] of tools[command] ?? []) {
      const match = given.match(pattern);
      const answered = match && answer({ ...match.groups, scope }, options?.input);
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
  };
}
