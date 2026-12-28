import { chmodSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { launch } from "../src/launch/index.ts";
import { takenName } from "../src/launch/names.ts";
import { mainBranch, projectStep } from "../src/launch/project.ts";
import { fakeContext } from "./helpers/context.ts";
import {
  appFolder,
  committedApp,
  fakeRun,
  linkedApp,
  newApp,
  writeFiles,
} from "./helpers/launch.ts";
import { git, type ServiceOptions, services } from "./helpers/services.ts";

const GO_AHEAD = "Go ahead? [y/N]";
const TAKEN = "Vercel already has my-app. Type it again to use that one, or another name:";
const ORIGIN = "https://github.com/you/my-app.git";
const TWO_TEAMS = [
  { id: "team_1", slug: "mine", name: "Mine" },
  { id: "team_2", slug: "work", name: "Work" },
];

type Options = Omit<ServiceOptions, "cwd"> & { args?: string[] };

/** `launch` in `cwd`, over services of its own or, to run again, over `on`. */
async function launched(cwd: string, opts: Options = {}, on = services({ cwd, ...opts })) {
  const { ctx, out } = fakeContext({ cwd, on });
  const code = await launch(ctx, opts.args ?? []);
  return { on, code, out, asked: on.asked.map((a) => a.question.trim()) };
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
    expect(out.at(-1)).toBe("  ✓ 1  my-app");
    expect(git(cwd, "status", "--porcelain")).toBe("");
    expect(commits(cwd)).toBe("chore: start from the template");
    expect(git(cwd, "ls-files").split("\n")).toEqual([
      ".env.example",
      ".gitignore",
      "package.json",
      "src/app/page.tsx",
    ]);
    expect(on.changes).toEqual(["vercel project my-app"]);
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
    const { on, out, code } = await launched(cwd, {
      typed: ["y"],
      projects: [{ name: "my-app" }],
    });
    expect(code).toBe(0);
    expect(out).toContain("  1. commit these files");
    expect(commits(cwd)).toBe("chore: start from the template");
    expect(on.changes).toEqual([]);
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
    const { code, out } = await launched(cwd, { projects: [{ name: "my-app", live: true }] });
    expect(code).toBe(0);
    expect(out.at(-1)).toBe("Everything is in place.");
    expect(commits(cwd)).toBe("chore: start");
  });

  it("stops in a subfolder of a repository, and points at the runbook", async () => {
    const top = newApp();
    const cwd = join(top, "apps/web");
    writeFiles(cwd, { "package.json": JSON.stringify({ name: "my-app" }) });
    const { on, code, out } = await launched(cwd, { typed: [] });
    expect(code).toBe(1);
    expect(out.at(-1)).toBe(
      "Vercel project: this app is in apps/web, a subfolder of its repository, which `stack launch` does not take live: docs/runbook.md, §3 has the steps.",
    );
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
    expect(asked).toHaveLength(2);
    expect(asked[0]).toContain("1. Mine\n    2. Work\n");
    expect(out).toContain("  1. create the Vercel project my-app in Work");
    expect(on.state.projects[0]?.accountId).toBe("team_2");
  });

  it("works in the personal account of an owner who is in no team", async () => {
    const cwd = committedApp();
    const { on, code } = await launched(cwd, { typed: ["y"], teams: [] });
    expect(code).toBe(0);
    expect(linkOf(cwd)?.orgId).toBe("user_1");
    expect(on.calls.filter((c) => c.args.join(" ").includes("teamId"))).toEqual([]);
  });

  it.each([
    ["the owner is in one other", TWO_TEAMS.slice(0, 1), "--team: choose one of Mine (mine)"],
    ["the owner is in none", [], "--team: this Vercel account is in no team"],
  ])("does not take another team for the one --team names: %s", async (_, teams, problem) => {
    const { on, code, out } = await launched(committedApp(), {
      args: ["--team", "work", "--yes"],
      teams,
    });
    expect(code).toBe(1);
    expect(out.at(-1)).toBe(`Vercel project: ${problem}`);
    expect(on.changes).toEqual([]);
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
    expect(on.changes).toEqual([]);
    expect(linkOf(cwd)).toEqual({ projectId: "prj_2", orgId: "team_1", projectName: "my-app" });
  });

  it("creates another when another name is typed", async () => {
    const cwd = committedApp();
    const { on, asked } = await launched(cwd, { typed: ["other-name", "y"], projects });
    expect(asked).toEqual([TAKEN, GO_AHEAD]);
    expect(on.changes).toEqual(["vercel project other-name"]);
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
    expect(on.changes).toEqual(changes);
    expect(linkOf(cwd)?.projectName).toBe(name);
  });

  it("does not ask for a name that only starts another's", async () => {
    const { on, asked } = await launched(committedApp(), {
      typed: ["y"],
      projects: [{ name: "my-app-docs" }],
    });
    expect(asked).toEqual([GO_AHEAD]);
    expect(on.changes).toEqual(["vercel project my-app"]);
  });

  it("with no terminal says what would answer, and creates nothing", async () => {
    const { on, code, out } = await launched(committedApp(), { args: ["--yes"], projects });
    expect(code).toBe(1);
    expect(out.slice(-2)).toEqual(["This run needs:", "  --project"]);
    expect(on.changes).toEqual([]);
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
    expect(on.changes).toEqual(["vercel project my-app"]);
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
      ],
    });
    expect(code).toBe(0);
    expect(asked).toEqual([
      `${DEPLOYED}    1. other-name\n    2. None of these\n  Type a number:`,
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

  it("offers none that is connected to another repository, whatever the search answers", async () => {
    const cwd = committedApp(ORIGIN);
    const on = services({ cwd, typed: [] });
    const others = [connected("my-app-2"), connected("my-app", "someone"), undefined];
    const found = others.map((link, n) => ({
      id: `prj_${n}`,
      name: `n${n}`,
      accountId: "t",
      link,
    }));
    const { run } = await fakeRun({
      cwd,
      on,
      answer: (_, args) =>
        args[1]?.includes("repoUrl=") ? { stdout: JSON.stringify(found), code: 0 } : undefined,
    });
    expect(await projectStep(run).look()).toMatchObject({
      line: "create the Vercel project my-app",
    });
    expect(on.asked).toEqual([]);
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
    expect(free.on.changes).toEqual(["vercel project my-app"]);

    const cwd = committedApp(ORIGIN);
    const taken = await launched(cwd, {
      typed: ["2", "my-app", "y"],
      projects: [live, { name: "my-app" }],
    });
    expect(taken.asked.slice(1)).toEqual([TAKEN, GO_AHEAD]);
    expect(taken.on.changes).toEqual([]);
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

  it.each([
    ["one of them", "other-name", []],
    ["another", "third-name", ["vercel project third-name"]],
  ])("does not ask when --project names %s", async (_, name, changes) => {
    const cwd = committedApp(ORIGIN);
    const { on, asked } = await launched(cwd, {
      args: ["--project", name],
      typed: ["y"],
      projects: [live],
    });
    expect(asked).toEqual([GO_AHEAD]);
    expect(on.changes).toEqual(changes);
    expect(linkOf(cwd)?.projectName).toBe(name);
  });
});

describe("a linked folder", () => {
  it("is done in a linked folder, and says so when the project is gone", async () => {
    const cwd = linkedApp();
    const there = await launched(cwd, { typed: [], projects: [{ name: "my-app" }] });
    expect(there.code).toBe(0);
    expect(there.out.at(-1)).toBe("Everything is in place.");

    const gone = await launched(cwd, { typed: [] });
    expect(gone.code).toBe(1);
    expect(gone.out.at(-1)).toBe(
      "Vercel project: this folder is linked to the Vercel project my-app (.vercel/project.json), and Vercel did not show it to this account. Sign in to the account that has it. Only if that project was deleted, delete .vercel/project.json and run this again.",
    );
    expect(gone.on.changes).toEqual([]);
    expect(linkOf(cwd)?.projectId).toBe("prj_1");
  });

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
