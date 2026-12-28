// The services `stack launch` reaches, as one fake that keeps state: a service is a table of the calls it answers, each in the shape the real tool gave against a stand-in server. `git` is the real program, in the test's folder.
import { execFile, execFileSync } from "node:child_process";
import type { CommandContext } from "@wwchen/stack";
import { type Call, fakeTerminal } from "./context.ts";

type Answer = { stdout: string; code: number };
/** A service's calls: the arguments of each, joined by spaces, and its answer, from the pattern's named groups and what came on stdin. */
type Answers = [args: RegExp, answer: (at: Record<string, string>, input?: string) => Answer][];
/** Adds a line to `changes`, once `state` holds the change. */
type Change = (line: string) => void;

export type VercelProject = {
  id: string;
  name: string;
  /** The team it is in, or the user of a personal account. */
  accountId: string;
  rootDirectory: string | null;
  link?: { type: string; org: string; repo: string };
  domains: {
    name: string;
    redirect: string | null;
    gitBranch: string | null;
    customEnvironmentId: string | null;
  }[];
  envs: { id: string; key: string; type: string; target: string[]; gitBranch?: string }[];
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
  /** Vercel's teams; with none, the owner works in their personal account. */
  teams: { id: string; slug: string; name: string }[];
  /** Vercel's projects. */
  projects: VercelProject[];
  deployments: Deployment[];
};

export type ServiceOptions = {
  /** The folder `git` runs in. */
  cwd?: string;
  /** What a person types, one line a question; without it there is no terminal. */
  typed?: string[];
  /** One team, `Mine`, by default. */
  teams?: State["teams"];
  /** Vercel projects that are there from the start, in the first team unless `accountId` says otherwise; production has run in a `live` one. */
  projects?: (Partial<VercelProject> & { name: string; live?: true })[];
};

/** The Vercel account a call without a team is about. */
const VERCEL_USER = { id: "user_1", username: "acme" };

/** Git without this machine's settings, and with an identity. */
const gitEnv = {
  PATH: process.env.PATH,
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "You",
  GIT_AUTHOR_EMAIL: "you@example.com",
  GIT_COMMITTER_NAME: "You",
  GIT_COMMITTER_EMAIL: "you@example.com",
};

/** Runs `git` in `cwd` for a test's own use, and gives its output without the last line break. */
export const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, { cwd, env: gitEnv, encoding: "utf8" }).trimEnd();

/** Runs `git` as `exec` does; its messages are dropped. */
const execGit = (cwd: string, args: string[]) =>
  new Promise<Answer>((resolve, reject) => {
    execFile("git", args, { cwd, env: gitEnv }, (error, stdout) => {
      if (error && typeof error.code !== "number") reject(error);
      else resolve({ stdout, code: Number(error?.code ?? 0) });
    });
  });

const text = (stdout: string): Answer => ({ stdout: `${stdout}\n`, code: 0 });
const json = (value: unknown): Answer => ({ stdout: JSON.stringify(value), code: 0 });
const refused: Answer = { stdout: "", code: 1 };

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
  accountId: state.teams[0]?.id ?? VERCEL_USER.id,
  rootDirectory: null,
  domains: [
    {
      name: `${given.name}.vercel.app`,
      redirect: null,
      gitBranch: null,
      customEnvironmentId: null,
    },
  ],
  envs: [],
  ...given,
});

function vercel(state: State, change: Change): Answers {
  const accountOf = (query: URLSearchParams) => query.get("teamId") ?? VERCEL_USER.id;
  /** The account's projects: one in a team is there only for a call that names the team. */
  const projectsFor = (query: URLSearchParams) =>
    state.projects.filter((project) => project.accountId === accountOf(query));
  /** What the API says of a project; it has no `link` when it is connected to nothing. */
  const shown = ({ domains: _domains, envs: _envs, ...project }: VercelProject) => project;
  const addressOf = ({ link }: VercelProject) =>
    link && `https://github.com/${link.org}/${link.repo}`.toLowerCase();
  /** An answer about one project, which is refused when the account has no such project. */
  const about =
    (answer: (project: VercelProject) => Answer): Answers[number][1] =>
    ({ id, query }) => {
      const project = projectsFor(new URLSearchParams(query)).find((p) => p.id === id);
      return project ? answer(project) : refused;
    };

  return [
    [/^--version$/, () => text("69.10.0")],
    [/^api \/v2\/user --raw$/, () => json({ user: VERCEL_USER })],
    [/^api \/v2\/teams --paginate --raw$/, () => json(state.teams)],
    [
      /^api \/v9\/projects(?<query>\?\S+) --paginate --raw$/,
      ({ query }) => {
        const asked = new URLSearchParams(query);
        const [search, repoUrl] = [asked.get("search"), asked.get("repoUrl")];
        const found = projectsFor(asked)
          .filter((project) => search === null || project.name.includes(search))
          .filter((project) => repoUrl === null || addressOf(project) === repoUrl.toLowerCase());
        return json(found.map(shown));
      },
    ],
    [
      /^api \/v9\/projects\/(?<id>[^/?\s]+)(?<query>\?\S+)? --raw$/,
      about((project) => json(shown(project))),
    ],
    [
      /^api \/v11\/projects(?<query>\?\S+)? -X POST --input - --raw$/,
      ({ query }, input = "") => {
        const asked = new URLSearchParams(query);
        const { name } = JSON.parse(input) as { name: string };
        if (projectsFor(asked).some((project) => project.name === name)) return refused;
        const project = vercelProject(state, { name, accountId: accountOf(asked) });
        state.projects.push(project);
        change(`vercel project ${name}`);
        return json(shown(project));
      },
    ],
    [
      /^api \/v9\/projects\/(?<id>[^/?\s]+)\/domains(?<query>\?\S+)? --paginate --raw$/,
      about(({ domains }) => json(domains)),
    ],
    [
      /^api \/v10\/projects\/(?<id>[^/?\s]+)\/env(?<query>\?\S+)? --paginate --raw$/,
      about(({ envs }) => json(envs)),
    ],
    [
      /^api \/v6\/deployments(?<query>\?\S+&limit=1\S*) --raw$/,
      ({ query }) => {
        const asked = new URLSearchParams(query);
        const states = asked.get("state")?.split(",");
        const project = projectsFor(asked).find((p) => p.id === asked.get("projectId"));
        if (!project) return refused;
        const found = state.deployments
          .filter((d) => d.projectId === project.id && d.target === asked.get("target"))
          .filter((d) => !states || states.includes(d.state))
          .slice(0, 1)
          .map(({ uid, url, state, inspectorUrl }) => ({ uid, url, state, inspectorUrl }));
        return json({ deployments: found, pagination: { count: found.length, next: null } });
      },
    ],
  ];
}

/** A production deployment that serves `project`. */
const production = (project: VercelProject): Deployment => ({
  uid: `dpl_${project.id}`,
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
    teams: opts.teams ?? [{ id: "team_1", slug: "mine", name: "Mine" }],
    projects: [],
    deployments: [],
  };
  for (const { live, ...given } of opts.projects ?? []) {
    const project = vercelProject(state, given);
    state.projects.push(project);
    if (live) state.deployments.push(production(project));
  }

  const calls: Call[] = [];
  const changes: string[] = [];
  const secrets: string[] = [];
  let cut: number | undefined;
  const change: Change = (line) => {
    changes.push(line);
    if (changes.length === cut) throw new Error(`cut short after "${line}"`);
  };
  const tools: Record<string, Answers> = { gh: gh(), vercel: vercel(state, change) };

  const exec: CommandContext["exec"] = async (command, args, options) => {
    calls.push({ command, args, options });
    if (command === "git") {
      if (!opts.cwd) throw new Error("git, in a test that gives services() no folder");
      return execGit(opts.cwd, args);
    }
    const given = args.join(" ");
    for (const [pattern, answer] of tools[command] ?? []) {
      const match = given.match(pattern);
      if (match) return answer(match.groups ?? {}, options?.input);
    }
    throw new Error(`a call no test expects: ${command} ${given}`);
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
