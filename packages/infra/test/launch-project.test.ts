import { chmodSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { writeProjectLink } from "@wwchen/stack/vercel";
import { describe, expect, it } from "vitest";
import { launch } from "../src/launch/index.ts";
import { takenName } from "../src/launch/names.ts";
import { mainBranch, projectStep } from "../src/launch/project.ts";
import { Undecided } from "../src/launch/run.ts";
import { fakeContext } from "./helpers/context.ts";
import {
  appFolder,
  CONNECTED,
  committedApp,
  fakeRun,
  linkedApp,
  liveEnding,
  newApp,
  ORIGIN,
  REPOSITORY_DONE,
  REPOSITORY_MADE,
  RUNBOOK_AT,
  siteUp,
  TWO_TEAMS,
  writeFiles,
} from "./helpers/launch.ts";
import { git, type ServiceOptions, services } from "./helpers/services.ts";

const GO_AHEAD = "Go ahead? [y/N]";
const TAKEN = "Vercel already has my-app. Type it again to use that one, or another name:";

type Options = Omit<ServiceOptions, "cwd"> & {
  args?: string[];
  /** Answers a call ahead of the services. */
  answer?: NonNullable<Parameters<typeof fakeContext>[0]>["answer"];
};

/** `launch` in `cwd`, over services of its own or, to run again, over `on`. */
async function launched(cwd: string, opts: Options = {}, on = services({ cwd, ...opts })) {
  const { ctx, out } = fakeContext({ cwd, on, answer: opts.answer });
  // What was said and asked, in its order.
  const seen: string[] = [];
  const { ask, log } = ctx;
  ctx.log = (line) => {
    seen.push(line);
    log(line);
  };
  ctx.ask = (question, options) => {
    seen.push(question.trim());
    return ask(question, options);
  };
  const code = await launch(ctx, opts.args ?? [], siteUp());
  return { on, code, out, seen, asked: on.asked.map((a) => a.question.trim()) };
}

/** The step over a run of its own, for what it finds and what the run then knows. */
async function step(cwd: string, { args = [], ...opts }: Options = {}) {
  const on = services({ cwd, ...opts });
  const { run } = await fakeRun({ cwd, on, args });
  return { run, on, step: projectStep(run) };
}

const linkOf = (cwd: string) => {
  const path = join(cwd, ".vercel/project.json");
  return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : undefined;
};
const commits = (cwd: string) => git(cwd, "log", "--all", "--format=%s");
const connected = (repo: string, org = "you") => ({ type: "github", org, repo });

describe("the commit", () => {
  it("commits the files, then creates the project and links the folder", async () => {
    const cwd = newApp();
    const { on, code, out, asked } = await launched(cwd, { typed: ["y"] });
    expect(code).toBe(0);
    expect(asked).toEqual([GO_AHEAD]);
    expect(out).toContain("  1. commit these files and create the Vercel project my-app");
    expect(out.slice(-6)).toEqual([
      "  ✓ 1  my-app",
      "  ✓ 2  https://my-app.vercel.app",
      `  ✓ 3  ${REPOSITORY_DONE}`,
      "",
      ...liveEnding(),
    ]);
    expect(git(cwd, "status", "--porcelain")).toBe("");
    expect(commits(cwd)).toBe("chore: start from the template");
    expect(git(cwd, "ls-files").split("\n")).toEqual([
      ".env.example",
      ".gitignore",
      "package.json",
      "src/app/page.tsx",
    ]);
    expect(on.changes).toEqual([
      "vercel project my-app",
      "vercel deploy my-app",
      ...REPOSITORY_MADE,
    ]);
    expect(linkOf(cwd)).toEqual({ projectId: "prj_1", orgId: "team_1", projectName: "my-app" });
    expect(existsSync(join(cwd, ".env.local"))).toBe(false);
    const created = on.calls.find((call) => call.args.includes("POST"));
    expect(JSON.parse(created?.options?.input ?? "")).toEqual({
      name: "my-app",
      framework: "nextjs",
    });
  });

  it("changes nothing, in the folder or at Vercel, until the yes", async () => {
    const cwd = newApp();
    const { on, code } = await launched(cwd, { typed: ["n"] });
    expect(code).toBe(1);
    expect(on.changes).toEqual([]);
    expect(commits(cwd)).toBe("");
    expect(git(cwd, "ls-files")).toBe("");
    expect(linkOf(cwd)).toBeUndefined();
  });

  it("creates nothing when Git refuses the commit", async () => {
    const cwd = newApp();
    writeFiles(cwd, { ".git/hooks/pre-commit": "#!/bin/sh\nexit 1\n" });
    chmodSync(join(cwd, ".git/hooks/pre-commit"), 0o755);
    const { on, code, out } = await launched(cwd, { typed: ["y"] });
    expect(code).toBe(1);
    expect(out.slice(-2)).toEqual([
      "  ✗ 1  Vercel project: git commit failed (exit 1): what it said is above.",
      "Run this again to carry on from here.",
    ]);
    expect(on.changes).toEqual([]);
    expect(linkOf(cwd)).toBeUndefined();
    // Git's reason is on the screen only when its stderr is left alone.
    const commit = on.calls.find((call) => call.args[0] === "commit");
    expect(commit?.options?.quiet).toBeUndefined();
  });

  it("commits in a folder that is linked already", async () => {
    const cwd = newApp();
    const link = { projectId: "prj_1", orgId: "team_1", projectName: "my-app" };
    writeFiles(cwd, { ".vercel/project.json": JSON.stringify(link) });
    git(cwd, "remote", "add", "origin", ORIGIN);
    const { on, out, code } = await launched(cwd, {
      typed: ["y"],
      projects: [{ name: "my-app", ...CONNECTED }],
    });
    expect(code).toBe(0);
    expect(out).toContain("  1. commit these files");
    expect(commits(cwd)).toBe("chore: start from the template");
    expect(on.changes).toEqual(["vercel deploy my-app"]);
  });

  it("leaves the commit of a live app to its owner", async () => {
    const cwd = newApp();
    git(cwd, "remote", "add", "origin", ORIGIN);
    const { on, out, code } = await launched(cwd, {
      typed: ["1", "y"],
      projects: [{ name: "my-app", link: connected("my-app"), live: true }],
    });
    expect(code).toBe(1);
    expect(out).toContain("  1. link this folder to the Vercel project my-app");
    expect(linkOf(cwd)?.projectId).toBe("prj_1");
    expect(commits(cwd)).toBe("");
    expect(on.changes).toEqual([]);
    expect(out.at(-1)).toBe(
      "  commit this app's files: production has run, and this folder has no commit.",
    );
  });
});

describe("the folder", () => {
  it.each([
    ["a changed file", "src/app/page.tsx"],
    ["a file Git does not know", "src/app/about.tsx"],
  ])("stops with uncommitted changes before production has run: %s", async (_, path) => {
    const cwd = committedApp();
    writeFiles(cwd, { [path]: "export default () => 1;\n" });
    const { on, code, out } = await launched(cwd, { typed: [] });
    expect(code).toBe(1);
    expect(out.at(-1)).toBe(
      "Vercel project: this folder has uncommitted changes, and what goes live is a commit on main: commit them, then run this again.",
    );
    expect(on.changes).toEqual([]);
  });

  it.each([
    ["on another branch", ["switch", "--quiet", "--create", "topic"], "on topic"],
    ["on no branch", ["switch", "--quiet", "--detach"], "on no branch"],
  ])("stops off the main branch before production has run: %s", async (_, args, where) => {
    const cwd = linkedApp();
    git(cwd, ...args);
    const { on, code, out } = await launched(cwd, { typed: [], projects: [{ name: "my-app" }] });
    expect(code).toBe(1);
    expect(out.at(-1)).toBe(
      `Vercel project: this folder is ${where}, and what goes live is a commit on main: run \`git switch main\`, then run this again.`,
    );
    expect(on.changes).toEqual([]);
  });

  it("does not mind them once it has", async () => {
    const cwd = linkedApp();
    git(cwd, "switch", "--quiet", "--create", "topic");
    writeFiles(cwd, { "src/app/page.tsx": "export default () => 1;\n" });
    const projects = [{ name: "my-app", ...CONNECTED, live: true as const }];
    const { code, out } = await launched(cwd, { projects });
    expect(code).toBe(0);
    expect(out.slice(-3)).toEqual(["Everything is in place.", ...liveEnding()]);
    expect(commits(cwd)).toBe("chore: start");
  });

  it("stops in a subfolder of a repository, and points at the runbook", async () => {
    const top = newApp();
    const cwd = join(top, "apps/web");
    writeFiles(cwd, { "package.json": JSON.stringify({ name: "my-app" }) });
    const { on, code, out } = await launched(cwd, { typed: [] });
    expect(code).toBe(1);
    expect(out.slice(-2)).toEqual([
      "Vercel project: this app is in apps/web, a subfolder of its repository, which `stack launch` does not take live: docs/runbook.md, §3 has the steps.",
      RUNBOOK_AT,
    ]);
    // Only the accounts were asked for: no team, and no project.
    expect(on.calls.filter((c) => /projects|teams/.test(c.args.join(" ")))).toEqual([]);
  });

  it("stops outside a repository, and says how to make one", async () => {
    const { on, code, out } = await launched(appFolder(), { typed: [] });
    expect(code).toBe(1);
    expect(out.at(-1)).toBe(
      "Vercel project: this folder is not in a Git repository: run `git init -b main`, then run this again.",
    );
    expect(on.changes).toEqual([]);
  });
});

describe("the project's team", () => {
  it.each(["work", "Work"])(
    "names the team when there is more than one: --team %s",
    async (team) => {
      const cwd = newApp();
      const { on, out, asked } = await launched(cwd, {
        args: ["--team", team],
        typed: ["y"],
        teams: TWO_TEAMS,
        // A name another team has is free in this one.
        projects: [{ name: "my-app", accountId: "team_1" }],
      });
      expect(out).toContain("  1. commit these files and create the Vercel project my-app in Work");
      expect(asked).toEqual([GO_AHEAD]);
      expect(on.state.projects.map((p) => p.accountId)).toEqual(["team_1", "team_2"]);
      expect(linkOf(cwd)?.orgId).toBe("team_2");
    },
  );

  it("asks which team when there is more than one", async () => {
    const cwd = committedApp();
    const { on, out, asked } = await launched(cwd, { typed: ["2", "y"], teams: TWO_TEAMS });
    expect(asked).toEqual([
      "Which Vercel account is this app's?\n    1. Mine\n    2. Work\n  Type a number:",
      GO_AHEAD,
    ]);
    expect(out).toContain("  1. create the Vercel project my-app in Work");
    expect(on.state.projects[0]?.accountId).toBe("team_2");
  });

  it("tells teams of one name apart, and shows the slug of one without a name", async () => {
    const teams = [
      { id: "team_1", slug: "work", name: "Work" },
      { id: "team_2", slug: "work-2", name: "Work" },
      { id: "team_3", slug: "third", name: null },
    ];
    const { out, asked } = await launched(committedApp(), { typed: ["2", "y"], teams });
    expect(asked[0]).toContain("1. Work (work)\n    2. Work (work-2)\n    3. third\n");
    expect(out).toContain("  1. create the Vercel project my-app in Work (work-2)");
  });

  it("does not take another account for the one --team names", async () => {
    const { on, code, out } = await launched(committedApp(), { args: ["--team", "work", "--yes"] });
    expect(code).toBe(1);
    expect(out.at(-1)).toBe("Vercel project: --team: choose one of Mine (mine)");
    expect(on.changes).toEqual([]);
  });
});

describe("a personal account at Vercel", () => {
  const PERSONAL = "your personal account (acme)";
  const WHICH = `Which Vercel account is this app's?\n    1. ${PERSONAL}\n    2. Mine\n  Type a number:`;
  const live = {
    name: "other-name",
    accountId: "user_1",
    link: connected("my-app"),
    live: true,
  } as const;

  it("is asked about beside a single team, and a live project in it is found", async () => {
    const beside = await launched(committedApp(), { personal: true, typed: ["1", "y"] });
    expect(beside.asked).toEqual([WHICH, GO_AHEAD]);

    const cwd = committedApp(ORIGIN);
    const { on, code, out, asked } = await launched(cwd, {
      personal: true,
      typed: ["1", "y"],
      projects: [live],
    });
    expect(code).toBe(0);
    expect(asked).toEqual([
      expect.stringContaining(`1. other-name in ${PERSONAL}\n    2. None of these\n`),
      GO_AHEAD,
    ]);
    expect(out).toContain(`  1. link this folder to the Vercel project other-name in ${PERSONAL}`);
    expect(on.changes).toEqual([]);
    expect(linkOf(cwd)).toEqual({ projectId: "prj_1", orgId: "user_1", projectName: "other-name" });
  });

  it("is where the run knows by the look that production has run", async () => {
    const { step: project, run } = await step(committedApp(ORIGIN), {
      personal: true,
      args: ["--team", "acme", "--project", "other-name"],
      projects: [live],
    });
    expect(await project.look()).toMatchObject({ is: "todo", live: true });
    expect(run.live).toBe(true);
  });

  it("gets the project when it is chosen, and the next run finds it there", async () => {
    const cwd = newApp();
    const on = services({ cwd, personal: true, typed: ["y"] });
    const args = ["--team", "acme"];
    const { code, out } = await launched(cwd, { args }, on);
    expect(code).toBe(0);
    expect(out).toContain(
      `  1. commit these files and create the Vercel project my-app in ${PERSONAL}`,
    );
    expect(on.state.projects.map((p) => p.accountId)).toEqual(["user_1"]);
    expect(linkOf(cwd)?.orgId).toBe("user_1");
    expect(on.calls.filter((c) => c.args.join(" ").includes("teamId"))).toEqual([]);
    // The link alone does not take `vercel api` to the personal account.
    const again = await launched(cwd, {}, on);
    expect(again.code).toBe(0);
    expect(again.out.slice(-3)).toEqual(["Everything is in place.", ...liveEnding()]);
  });

  it("is not asked about when there is no team", async () => {
    const cwd = committedApp();
    const { code, out, asked } = await launched(cwd, { personal: true, teams: [], typed: ["y"] });
    expect(code).toBe(0);
    expect(asked).toEqual([GO_AHEAD]);
    expect(out).toContain("  1. create the Vercel project my-app");
    expect(linkOf(cwd)?.orgId).toBe("user_1");
  });

  it("is never offered to an owner who has only teams", async () => {
    const one = await launched(committedApp(), { typed: ["y"] });
    expect(one.asked).toEqual([GO_AHEAD]);
    const two = await launched(committedApp(), { typed: ["1", "y"], teams: TWO_TEAMS });
    expect(two.asked[0]).not.toContain("personal");
    const named = await launched(committedApp(), { args: ["--team", "acme", "--yes"] });
    expect(named.code).toBe(1);
    expect(named.on.changes).toEqual([]);
    for (const { on } of [one, two, named]) {
      expect(on.calls.filter((c) => c.args.includes("--scope"))).toEqual([]);
    }
  });

  it("is not looked in for an owner who has only teams, whatever the link says", async () => {
    const cwd = committedApp();
    const link = { projectId: "prj_1", orgId: "user_1", projectName: "my-app" };
    writeFiles(cwd, { ".vercel/project.json": JSON.stringify(link) });
    const { on, code, out } = await launched(cwd, { typed: [] });
    expect(code).toBe(1);
    expect(out.at(-1)).toContain("Vercel did not show it to this account");
    expect(on.calls.filter((c) => c.args.includes("--scope"))).toEqual([]);
  });

  it("stops when there is no account to work in", async () => {
    const { code, out } = await launched(committedApp(), { typed: [], teams: [] });
    expect(code).toBe(1);
    expect(out.at(-1)).toBe(
      "Vercel project: this Vercel account has no team, and no project can be made without one.",
    );
  });
});

describe("a project that has the name", () => {
  const projects = [{ name: "my-app-docs" }, { name: "my-app" }];

  it("asks before using a project that has the name", async () => {
    const cwd = committedApp();
    const { on, out, asked, code } = await launched(cwd, { typed: ["my-app", "y"], projects });
    expect(code).toBe(0);
    expect(asked).toEqual([TAKEN, GO_AHEAD]);
    expect(out).toContain("  1. link this folder to the Vercel project my-app");
    expect(on.changes).toEqual(["vercel deploy my-app", ...REPOSITORY_MADE]);
    expect(linkOf(cwd)).toEqual({ projectId: "prj_2", orgId: "team_1", projectName: "my-app" });
  });

  it("creates another when another name is typed", async () => {
    const cwd = committedApp();
    const { on, asked } = await launched(cwd, { typed: ["other-name", "y"], projects });
    expect(asked).toEqual([TAKEN, GO_AHEAD]);
    expect(on.changes).toEqual([
      "vercel project other-name",
      "vercel deploy other-name",
      ...REPOSITORY_MADE,
    ]);
    expect(linkOf(cwd)?.projectName).toBe("other-name");
  });

  it.each([
    ["my-app", []],
    ["other-name", ["vercel project other-name"]],
  ])("does either without asking with --project %s", async (name, changes) => {
    const cwd = committedApp();
    const { on, asked } = await launched(cwd, {
      args: ["--project", name],
      typed: ["y"],
      projects,
    });
    expect(asked).toEqual([GO_AHEAD]);
    expect(on.changes).toEqual([...changes, `vercel deploy ${name}`, ...REPOSITORY_MADE]);
    expect(linkOf(cwd)?.projectName).toBe(name);
  });

  it("does not ask for a name that only starts another's", async () => {
    const { on, asked } = await launched(committedApp(), {
      typed: ["y"],
      projects: [{ name: "my-app-docs" }],
    });
    expect(asked).toEqual([GO_AHEAD]);
    expect(on.changes).toEqual([
      "vercel project my-app",
      "vercel deploy my-app",
      ...REPOSITORY_MADE,
    ]);
  });

  it("with no terminal says what would answer, and creates nothing", async () => {
    const { on, code, out } = await launched(committedApp(), { args: ["--yes"], projects });
    expect(code).toBe(1);
    expect(out.slice(-2)).toEqual([
      "This run needs:",
      "  --project: Vercel already has my-app. Type it again to use that one, or another name",
    ]);
    expect(on.changes).toEqual([]);

    const undecided = await step(committedApp(), { projects });
    await expect(undecided.step.look()).rejects.toBeInstanceOf(Undecided);
    const account = await step(committedApp(), { teams: TWO_TEAMS });
    await expect(account.step.look()).rejects.not.toBeInstanceOf(Undecided);

    const teams = await launched(committedApp(), { args: ["--yes"], teams: TWO_TEAMS });
    expect(teams.out.at(-1)).toBe(
      "  --team: Which Vercel account is this app's? One of Mine (mine), Work (work)",
    );
  });

  it("asks about the project a run made and could not link", async () => {
    const cwd = committedApp();
    const on = services({ cwd, typed: ["y", "my-app", "y"] });
    on.cutAfter(1);
    expect((await launched(cwd, {}, on)).code).toBe(1);
    expect(linkOf(cwd)).toBeUndefined();
    on.cutAfter();
    const again = await launched(cwd, {}, on);
    expect(again.code).toBe(0);
    expect(again.asked).toEqual([GO_AHEAD, TAKEN, GO_AHEAD]);
    expect(on.changes).toEqual([
      "vercel project my-app",
      "vercel deploy my-app",
      ...REPOSITORY_MADE,
    ]);
    expect(linkOf(cwd)?.projectId).toBe("prj_1");
  });
});

describe("a repository Vercel deploys already", () => {
  const live = { name: "other-name", link: connected("my-app"), live: true } as const;
  const DEPLOYED = "you/my-app deploys to Vercel already. Which project is this app's?\n";

  it("offers the projects this repository deploys to, even when there is one", async () => {
    const cwd = committedApp(ORIGIN);
    const { on, code, out, asked } = await launched(cwd, {
      typed: ["1", "y"],
      projects: [
        { name: "my-app-storybook", link: connected("my-app"), rootDirectory: "storybook-deploy" },
        { name: "unrelated", link: connected("unrelated") },
        { name: "my-app" },
        live,
        { name: "docs", link: connected("my-app"), rootDirectory: "apps/docs" },
      ],
    });
    expect(code).toBe(0);
    expect(asked).toEqual([
      `${DEPLOYED}    1. other-name\n    2. docs (in apps/docs)\n    3. None of these\n  Type a number:`,
      GO_AHEAD,
    ]);
    expect(out).toContain("  1. link this folder to the Vercel project other-name");
    expect(on.changes).toEqual([]);
    expect(linkOf(cwd)).toEqual({ projectId: "prj_4", orgId: "team_1", projectName: "other-name" });
  });

  it("links a folder even once production has run, and knows by the look that it has", async () => {
    const { step: project, run } = await step(committedApp(ORIGIN), {
      typed: ["1"],
      projects: [live],
    });
    expect(await project.look()).toMatchObject({
      is: "todo",
      line: "link this folder to the Vercel project other-name",
      live: true,
    });
    expect(run.live).toBe(true);
    expect(run.project?.name).toBe("other-name");
  });

  it("offers one that names the repository otherwise, as after a rename", async () => {
    const cwd = committedApp(ORIGIN);
    const old = { link: connected("old-name"), rootDirectory: "web" };
    const found = [{ id: "prj_1", name: "other-name", accountId: "team_1", ...old }];
    const { on, asked, code } = await launched(cwd, {
      typed: ["1", "y"],
      projects: [{ name: "other-name", live: true, ...old }],
      repositories: [{ name: "you/my-app" }],
      answer: (_, args) =>
        args[1]?.includes("repoUrl=") ? { stdout: JSON.stringify(found), code: 0 } : undefined,
    });
    expect(asked[0]).toContain("1. other-name (in web, connected to you/old-name)\n");
    expect(code).toBe(0);
    expect(on.changes).toEqual([]);
    expect(linkOf(cwd)?.projectId).toBe("prj_1");
  });

  it("with no terminal, names the projects --project takes", async () => {
    const { code, out } = await launched(committedApp(ORIGIN), {
      args: ["--yes"],
      projects: [live],
    });
    expect(code).toBe(1);
    expect(out.at(-1)).toBe(
      "  --project: you/my-app deploys to Vercel already. Which project is this app's? One of other-name",
    );
  });

  it.each([
    "https://github.com/you/my-app.git",
    "https://github.com/you/my-app",
    "https://github.com/You/My-App/",
    "git@github.com:you/my-app.git",
    "ssh://git@github.com/you/my-app",
    "ssh://git@ssh.github.com:443/you/my-app.git",
  ])("reads the owner and name from every spelling of origin: %s", async (origin) => {
    const {
      step: project,
      run,
      on,
    } = await step(committedApp(origin), {
      typed: ["1"],
      projects: [live],
    });
    await project.look();
    expect(on.asked).toHaveLength(1);
    // Vercel's link has the names in lower case: the same repository, not another.
    expect(on.asked[0]?.question).toContain("1. other-name\n");
    expect(run.project?.name).toBe("other-name");
  });

  it("sends no sign-in that origin holds", async () => {
    const { step: project, on } = await step(
      committedApp("https://you:ghp_secret@github.com/you/my-app.git"),
      { typed: ["1"], projects: [live] },
    );
    await project.look();
    expect(on.asked).toHaveLength(1);
    expect(JSON.stringify([on.calls, on.asked])).not.toContain("ghp_secret");
  });

  it("goes on to the app's name after none of these, and asks about one that is taken", async () => {
    const free = await launched(committedApp(ORIGIN), { typed: ["2", "y"], projects: [live] });
    expect(free.asked).toHaveLength(2);
    const connects = "vercel connect you/my-app";
    expect(free.on.changes).toEqual(["vercel project my-app", "vercel deploy my-app", connects]);

    const cwd = committedApp(ORIGIN);
    const taken = await launched(cwd, {
      typed: ["2", "my-app", "y"],
      projects: [live, { name: "my-app" }],
    });
    expect(taken.asked.slice(1)).toEqual([TAKEN, GO_AHEAD]);
    expect(taken.on.changes).toEqual(["vercel deploy my-app", connects]);
    expect(linkOf(cwd)?.projectId).toBe("prj_2");
  });

  it("asks once, however often the step looks, and knows the project it made", async () => {
    const cwd = committedApp(ORIGIN);
    const { step: project, run, on } = await step(cwd, { typed: ["2"], projects: [live] });
    const first = await project.look();
    expect(first).toMatchObject({ is: "todo", line: "create the Vercel project my-app" });
    expect(await project.look()).toEqual(first);
    await project.do();
    expect(run.project?.name).toBe("my-app");
    expect(await project.look()).toEqual({ is: "done", detail: "my-app" });
    expect(on.asked).toHaveLength(1);
  });

  it("does not ask when --project names one of them", async () => {
    const cwd = committedApp(ORIGIN);
    const { on, asked } = await launched(cwd, {
      args: ["--project", "other-name"],
      typed: ["y"],
      projects: [live],
    });
    expect(asked).toEqual([GO_AHEAD]);
    expect(on.changes).toEqual([]);
    expect(linkOf(cwd)?.projectName).toBe("other-name");
  });

  it.each([
    ["is free", "third-name"],
    ["another project has", "my-app"],
    ["is the choice of none", "None of these"],
  ])("makes no further project for --project, whose name %s", async (_, name) => {
    const cwd = committedApp(ORIGIN);
    const { on, code, out } = await launched(cwd, {
      args: ["--project", name, "--yes"],
      projects: [live, { name: "my-app" }],
    });
    expect(code).toBe(1);
    expect(out.at(-1)).toBe(
      `Vercel project: --project ${name}: you/my-app deploys to Vercel already, to other-name. Name one of its projects, or leave --project out and choose "None of these" at the terminal.`,
    );
    expect(on.changes).toEqual([]);
    expect(linkOf(cwd)).toBeUndefined();
  });
});

describe("a folder its owner links during the yes", () => {
  it("is asked about in its team, whichever account was picked before", async () => {
    const cwd = committedApp();
    const projects = [{ name: "by-hand", accountId: "team_2" }];
    const on = services({ cwd, personal: true, teams: TWO_TEAMS, typed: ["1", "y"], projects });
    const { ask } = on;
    let calls = 0;
    on.ask = (question, options) => {
      if (question.includes(GO_AHEAD)) {
        calls = on.calls.length;
        writeProjectLink(cwd, { projectId: "prj_1", orgId: "team_2", projectName: "by-hand" });
      }
      return ask(question, options);
    };
    expect((await launched(cwd, {}, on)).code).toBe(0);
    const after = on.calls.slice(calls).filter(({ args }) => args[0] === "api");
    expect(after.length).toBeGreaterThan(0);
    expect(after.filter(({ args }) => args.includes("--scope"))).toEqual([]);
  });

  it.each([
    ["with a commit", committedApp, []],
    ["with none", newApp, ["chore: start from the template"]],
  ])("keeps that link, and no project is made: %s", async (_, folder, made) => {
    const cwd = folder();
    const before = made.length > 0 ? [] : [commits(cwd)];
    const on = services({ cwd, typed: ["y"], projects: [{ name: "by-hand" }] });
    const { ask } = on;
    const link = { projectId: "prj_1", orgId: "team_1", projectName: "by-hand" };
    on.ask = (question, options) => {
      if (question.includes(GO_AHEAD)) writeProjectLink(cwd, link);
      return ask(question, options);
    };
    const { code, out } = await launched(cwd, {}, on);
    expect(on.changes.filter((line) => line.startsWith("vercel project"))).toEqual([]);
    expect(linkOf(cwd)).toEqual(link);
    expect(commits(cwd)).toBe([...before, ...made].join("\n"));
    expect(out).toContain("  ✓ 1  by-hand");
    expect(code).toBe(0);
  });
});

describe("a repository that deploys from another account", () => {
  const link = connected("my-app");
  const inWork = { name: "other-name", accountId: "team_2", link, live: true } as const;
  const WHICH = "Which Vercel account is this app's?\n    1. Mine\n    2. Work\n  Type a number:";
  const offers = (...choices: string[]) =>
    [
      "you/my-app deploys to Vercel already. Which project is this app's?",
      ...[...choices, "None of these"].map((choice, index) => `    ${index + 1}. ${choice}`),
      "  Type a number:",
    ].join("\n");
  /** The accounts that were asked what the repository deploys to: a team's id, or a username. */
  const looked = ({ calls }: ReturnType<typeof services>) =>
    calls
      .map(({ args }) => args.join(" "))
      .filter((line) => line.includes("repoUrl="))
      .map((line) =>
        line
          .match(/teamId=(\w+)|--scope (\w+)/)
          ?.slice(1)
          .join(""),
      );
  /** Has a team refuse every call about its projects, as one behind its own sign-in does, or those alone whose address has `part`. */
  const closed =
    (team: string, part = ""): Options["answer"] =>
    (_, args) =>
      args[1]?.startsWith("/v9/projects") &&
      args[1].includes(`teamId=${team}`) &&
      args[1].includes(part)
        ? { stdout: "", code: 1 }
        : undefined;
  const REFUSED =
    "Vercel project: vercel api /v9/projects failed (exit 1). Is the Vercel CLI signed in (`vercel login`)?";

  it("offers the projects of every account before it asks which account", async () => {
    const cwd = committedApp(ORIGIN);
    const { on, code, out, asked } = await launched(cwd, {
      personal: true,
      teams: TWO_TEAMS,
      typed: ["2", "y"],
      projects: [
        { name: "docs", accountId: "user_1", link, rootDirectory: "apps/docs" },
        { name: "storybook", accountId: "team_1", link, rootDirectory: "storybook-deploy" },
        inWork,
      ],
    });
    expect(asked).toEqual([
      offers("docs in your personal account (acme) (in apps/docs)", "other-name in Work"),
      GO_AHEAD,
    ]);
    expect(looked(on)).toEqual(["acme", "team_1", "team_2"]);
    expect(out).toContain("  1. link this folder to the Vercel project other-name in Work");
    expect(on.changes).toEqual([]);
    expect(linkOf(cwd)).toEqual({ projectId: "prj_3", orgId: "team_2", projectName: "other-name" });
    // The project is in a team, whichever account was asked before it.
    const about = on.calls.filter(({ args }) => args[1]?.includes("/projects/prj_3"));
    expect(about.filter(({ args }) => args.includes("--scope"))).toEqual([]);
    expect(code).toBe(0);
  });

  it("asks which account, and goes on to the app's name, after none of these", async () => {
    const { on, asked } = await launched(committedApp(ORIGIN), {
      teams: TWO_TEAMS,
      typed: ["2", "1", "y"],
      projects: [inWork],
    });
    expect(asked).toEqual([offers("other-name in Work"), WHICH, GO_AHEAD]);
    expect(on.changes[0]).toBe("vercel project my-app");
    expect(on.state.projects[1]?.accountId).toBe("team_1");
  });

  it("offers only the projects of the account --team names, when it has some", async () => {
    const { on, asked, code } = await launched(committedApp(ORIGIN), {
      args: ["--team", "work"],
      teams: TWO_TEAMS,
      typed: ["1", "y"],
      projects: [{ name: "first", accountId: "team_1", link }, inWork],
    });
    expect(asked).toEqual([offers("other-name in Work"), GO_AHEAD]);
    expect(looked(on)).toEqual(["team_2"]);
    expect(code).toBe(0);
  });

  it("offers those of the others when the account --team names has none", async () => {
    const options = { args: ["--team", "mine"], teams: TWO_TEAMS, projects: [inWork] };
    const cwd = committedApp(ORIGIN);
    const picked = await launched(cwd, { ...options, typed: ["1", "y"] });
    expect(picked.asked).toEqual([offers("other-name in Work"), GO_AHEAD]);
    expect(picked.on.changes).toEqual([]);
    expect(linkOf(cwd)?.orgId).toBe("team_2");
    expect(picked.code).toBe(0);

    const none = await launched(committedApp(ORIGIN), { ...options, typed: ["2", "y"] });
    expect(none.asked).toEqual([offers("other-name in Work"), GO_AHEAD]);
    expect(none.on.state.projects[1]).toMatchObject({ name: "my-app", accountId: "team_1" });
  });

  it("with no terminal needs --project, and names them with their accounts", async () => {
    const { on, code, out } = await launched(committedApp(ORIGIN), {
      args: ["--team", "mine", "--yes"],
      teams: TWO_TEAMS,
      projects: [inWork],
    });
    expect(code).toBe(1);
    expect(out.slice(-2)).toEqual([
      "This run needs:",
      "  --project: you/my-app deploys to Vercel already. Which project is this app's? One of other-name in Work",
    ]);
    expect(on.changes).toEqual([]);
  });

  it("takes the one --project names, and tells two of one name apart by --team", async () => {
    const cwd = committedApp(ORIGIN);
    const args = ["--project", "other-name", "--yes"];
    const one = await launched(cwd, { args, teams: TWO_TEAMS, projects: [inWork] });
    expect(one.on.changes).toEqual([]);
    expect(linkOf(cwd)?.orgId).toBe("team_2");
    expect(one.code).toBe(0);

    const projects = [{ ...inWork, accountId: "team_1" }, inWork];
    const two = await launched(committedApp(ORIGIN), { args, teams: TWO_TEAMS, projects });
    expect(two.code).toBe(1);
    expect(two.out.at(-1)).toBe(
      "Vercel project: --project other-name: you/my-app deploys to more than one project of that name: other-name in Mine, other-name in Work. Say which with --team.",
    );
    expect(two.on.changes).toEqual([]);

    const apart = committedApp(ORIGIN);
    const told = await launched(apart, {
      args: [...args, "--team", "work"],
      teams: TWO_TEAMS,
      projects,
    });
    expect(told.code).toBe(0);
    expect(linkOf(apart)?.orgId).toBe("team_2");
  });

  it.each([
    ["alone in its account", [inWork]],
    ["with more to tell of it", [{ ...inWork, rootDirectory: "web" }]],
    ["one of two that have one name", [{ ...inWork, accountId: "team_1" }, inWork]],
  ])("takes for --project what the need says it takes: %s", async (_, projects) => {
    const cwd = committedApp(ORIGIN);
    const on = services({ cwd, teams: TWO_TEAMS, projects });
    const unanswered = await launched(cwd, {}, on);
    const takes = unanswered.out.at(-1)?.split(" One of ")[1]?.split(", ").at(-1) ?? "";
    expect(takes).toMatch(/^other-name in Work/);
    // The second run has the folder linked.
    for (const _again of [1, 2]) {
      const { code, out } = await launched(cwd, { args: ["--project", takes, "--yes"] }, on);
      expect(code, out.join("\n")).toBe(0);
    }
    expect(linkOf(cwd)?.orgId).toBe("team_2");
    expect(on.changes).toEqual([]);
  });

  it("goes on without an account that does not answer, and says what was not checked before it asks", async () => {
    const { on, code, out, seen, asked } = await launched(committedApp(ORIGIN), {
      teams: TWO_TEAMS,
      typed: ["1", "y"],
      repositories: [{ name: "you/my-app" }],
      answer: closed("team_2"),
    });
    expect(asked).toEqual([WHICH, GO_AHEAD]);
    expect(on.changes[0]).toBe("vercel project my-app");
    const unchecked =
      "Not checked: whether you/my-app deploys to Vercel in Work already. That account did not answer.";
    expect(seen.indexOf(unchecked)).toBe(seen.indexOf(WHICH) - 1);
    expect(out.filter((line) => line === unchecked)).toHaveLength(1);
    expect(code).toBe(0);
  });

  it.each([
    ["--team names it", { args: ["--team", "work"], typed: [] }],
    ["its owner picks it", { typed: ["2"] }],
    ["it answers any other call", { typed: ["2", "y"], answer: closed("team_2", "repoUrl=") }],
  ])("stops when the account the app is to be in does not answer: %s", async (_, options) => {
    const { on, code, out } = await launched(committedApp(ORIGIN), {
      teams: TWO_TEAMS,
      answer: closed("team_2"),
      ...options,
    });
    expect(code).toBe(1);
    expect(out).toContain(REFUSED);
    expect(on.changes).toEqual([]);
  });

  it("asks no account in a linked folder, or in one with no origin", async () => {
    const linked = await launched(linkedApp(), {
      teams: TWO_TEAMS,
      projects: [{ name: "my-app", ...CONNECTED, live: true }],
    });
    expect(linked.code).toBe(0);
    const without = await launched(committedApp(), { teams: TWO_TEAMS, typed: ["1", "y"] });
    expect(without.code).toBe(0);
    for (const { on } of [linked, without]) expect(looked(on)).toEqual([]);
  });
});

describe("a linked folder", () => {
  it("is done in a linked folder, and says so when the project is gone", async () => {
    const cwd = linkedApp();
    const projects = [{ name: "my-app", ...CONNECTED, live: true as const }];
    const there = await launched(cwd, { typed: [], projects });
    expect(there.code).toBe(0);
    expect(there.out.slice(-3)).toEqual(["Everything is in place.", ...liveEnding()]);

    const gone = await launched(cwd, { typed: [] });
    expect(gone.code).toBe(1);
    expect(gone.out.at(-1)).toBe(
      "Vercel project: this folder is linked to the Vercel project my-app (.vercel/project.json), and Vercel did not show it to this account. Sign in to the account that has it. Only if that project was deleted, delete .vercel/project.json and run this again.",
    );
    expect(gone.on.changes).toEqual([]);
    expect(linkOf(cwd)?.projectId).toBe("prj_1");
  });

  it.each([
    ["--project", ["--project", "second"], "--project second", "first"],
    ["--team", ["--team", "work"], "--team work", "first in Mine"],
    ["a --team there is not", ["--team", "other"], "--team other", "first in Mine"],
  ])("stops for an option that names something else: %s", async (_, given, option, linked) => {
    const { on, code, out } = await launched(linkedApp(), {
      args: [...given, "--yes"],
      teams: TWO_TEAMS,
      projects: [{ name: "first" }, { name: "second" }],
    });
    expect(code).toBe(1);
    expect(out.at(-1)).toBe(
      `Vercel project: ${option}: this folder is linked to the Vercel project ${linked} (.vercel/project.json). Run this again without the option to go on with that one.`,
    );
    expect(on.changes).toEqual([]);
  });

  it.each(["work", "Work"])("takes the same command twice: --team %s", async (team) => {
    const cwd = newApp();
    const on = services({ cwd, teams: TWO_TEAMS });
    const args = ["--team", team, "--project", "other-name", "--yes"];
    expect((await launched(cwd, { args }, on)).code).toBe(0);
    const again = await launched(cwd, { args }, on);
    expect(again.code).toBe(0);
    expect(again.out.slice(-3)).toEqual(["Everything is in place.", ...liveEnding("other-name")]);
    expect(on.changes).toEqual([
      "vercel project other-name",
      "vercel deploy other-name",
      ...REPOSITORY_MADE,
    ]);
  });

  describe("when one account's name begins another's", () => {
    const teams = [
      { id: "team_1", slug: "acme", name: "Acme" },
      { id: "team_2", slug: "acme-staging", name: "Acme (staging)" },
    ];
    /** `launch --project <given>` in a folder that is linked to the `my-app` of `team`. */
    const linkedIn = (team: string, given: string) => {
      const cwd = linkedApp();
      writeProjectLink(cwd, { projectId: "prj_1", orgId: team, projectName: "my-app" });
      const projects = [{ name: "my-app", accountId: team, ...CONNECTED, live: true as const }];
      return launched(cwd, { args: ["--project", given, "--yes"], teams, projects });
    };

    it.each(["my-app in Acme (staging)", "my-app in Acme (staging) (in web)"])(
      "stops for a --project in the other: %s",
      async (given) => {
        const { on, code, out } = await linkedIn("team_1", given);
        expect(code).toBe(1);
        expect(out.at(-1)).toBe(
          `Vercel project: --project ${given}: this folder is linked to the Vercel project my-app in Acme (.vercel/project.json). Run this again without the option to go on with that one.`,
        );
        expect(on.changes).toEqual([]);
      },
    );

    it.each([
      ["team_1", "my-app in Acme"],
      ["team_1", "my-app in Acme (in web)"],
      ["team_1", "my-app in Acme (connected to you/other-app)"],
      ["team_2", "my-app in Acme (staging)"],
      ["team_2", "my-app in Acme (staging) (in web)"],
    ])("takes what a question offers for the linked project: %s, %s", async (team, given) => {
      const { code, out } = await linkedIn(team, given);
      expect(code, out.join("\n")).toBe(0);
    });
  });

  it.each(["null", "{}", '{"projectId":""}'])(
    "stops at a link file that names no project: %s",
    async (text) => {
      const cwd = committedApp();
      writeFiles(cwd, { ".vercel/project.json": text });
      const { on, code, out } = await launched(cwd, { args: ["--yes"] });
      expect(code).toBe(1);
      expect(out.at(-1)).toBe(
        "Vercel project: .vercel/project.json names no Vercel project: run `vercel link` if this app has one, or delete the file if it has none, then run this again.",
      );
      expect(on.changes).toEqual([]);
    },
  );

  it("knows by the look whether production has run", async () => {
    const cwd = linkedApp();
    const live = await step(cwd, { projects: [{ name: "my-app", live: true }] });
    expect(await live.step.look()).toEqual({ is: "done", detail: "my-app" });
    expect(live.run.live).toBe(true);
    const not = await step(cwd, { projects: [{ name: "my-app" }] });
    expect(await not.step.look()).toEqual({ is: "done", detail: "my-app" });
    expect(not.run.live).toBe(false);
  });
});

describe("takenName", () => {
  it.each([
    ["the wanted name when nothing has it", [], [], [], { name: "my-app", exists: false }],
    ["the option's, taken", ["other"], ["--repo", "other"], [], { name: "other", exists: true }],
    ["the option's, free", ["my-app"], ["--repo", "other"], [], { name: "other", exists: false }],
    ["the one typed again", ["my-app"], [], ["my-app"], { name: "my-app", exists: true }],
    ["another that is typed", ["my-app"], [], ["other"], { name: "other", exists: false }],
  ])("is %s", async (_, there: string[], args: string[], typed: string[], expected) => {
    const { run, asked } = await fakeRun({ args, typed });
    const exists = async (name: string) => there.includes(name);
    const q = { option: "repo", service: "GitHub", wanted: "my-app", exists };
    expect(await takenName(run, q)).toEqual(expected);
    expect(asked.map((a) => a.question)).toEqual(
      typed.map(
        () => "  GitHub already has my-app. Type it again to use that one, or another name: ",
      ),
    );
  });
});

describe("mainBranch", () => {
  it("is origin's, else main, else master, else the one checked out", async () => {
    const cwd = newApp();
    const main = async () => mainBranch((await step(cwd)).run);
    git(cwd, "symbolic-ref", "HEAD", "refs/heads/trunk");
    expect(await main()).toBe("trunk");
    git(cwd, "commit", "--quiet", "--allow-empty", "--message", "chore: start");
    expect(await main()).toBe("trunk");
    git(cwd, "branch", "main/old");
    expect(await main()).toBe("trunk");
    git(cwd, "branch", "master");
    expect(await main()).toBe("master");
    git(cwd, "branch", "--delete", "main/old");
    git(cwd, "branch", "main");
    expect(await main()).toBe("main");
    git(cwd, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/release/next");
    expect(await main()).toBe("release/next");
  });
});
