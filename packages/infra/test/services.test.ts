import { describe, expect, it } from "vitest";
import { CONNECTED, committedApp, linkedApp, ORIGIN, writeFiles } from "./helpers/launch.ts";
import { git, type ServiceOptions, services } from "./helpers/services.ts";

const TEAMS = [
  { id: "team_1", slug: "mine", name: "Mine" },
  { id: "team_2", slug: "work", name: "Work" },
];

/** What `vercel api` answers for the projects, and its exit code. */
async function projects(opts: ServiceOptions, ...scope: string[]) {
  const { exec } = services({ projects: [{ name: "my-app" }], ...opts });
  const args = ["api", "/v9/projects?search=my-app", "--paginate", "--raw", ...scope];
  const { stdout, code } = await exec("vercel", args);
  return code === 0 ? JSON.parse(stdout).map((p: { name: string }) => p.name) : code;
}

// What the fake refuses is what holds the code that is tested over it.
describe("the fake services", () => {
  it.each([
    ["push", ["push", "origin", "main"]],
    ["push behind options", ["-c", "a=push", "-c", "b=", "--no-pager", "push"]],
    ["fetch", ["fetch"]],
    ["pull", ["pull"]],
    ["ls-remote", ["-C", "status", "ls-remote", "--heads", "origin"]],
    ["clone", ["clone", "https://github.com/you/my-app.git"]],
    ["submodule", ["submodule", "update"]],
    ["remote update", ["remote", "update"]],
  ])("refuse a git command that reaches a remote: %s", async (_, args) => {
    const { exec } = services({ cwd: committedApp() });
    await expect(exec("git", args)).rejects.toThrow("a call no test expects: git");
  });

  it("let git work in the folder, where no other repository can be reached", async () => {
    const cwd = committedApp(committedApp());
    const { exec } = services({ cwd });
    expect((await exec("git", ["-c", "color.ui=never", "remote", "get-url", "origin"])).code).toBe(
      0,
    );
    expect(() => git(cwd, "fetch", "--quiet", "origin")).toThrow("'file' not allowed");
  });

  const AS_GH = ["-c", "credential.https://github.com.helper=!gh auth git-credential"];
  const push = [...AS_GH, "push", "origin", "main"];
  const heads = [...AS_GH, "ls-remote", "--heads", "origin"];

  it.each([ORIGIN, "git@github.com:you/my-app.git", "https://you:token@github.com/You/My-App"])(
    "let git push to and list a GitHub repository they have, and no other: %s",
    async (origin) => {
      const cwd = committedApp(origin);
      const repositories = [{ name: "you/my-app", branches: [] }];
      const { exec, state, changes } = services({ cwd, repositories });
      expect(await exec("git", heads)).toEqual({ stdout: "", code: 0 });
      expect((await exec("git", push)).code).toBe(0);
      const commit = git(cwd, "rev-parse", "main");
      expect((await exec("git", heads)).stdout).toBe(`${commit}\trefs/heads/main\n`);
      expect(git(state.repositories[0]?.folder ?? "", "rev-parse", "main")).toBe(commit);
      expect(changes).toEqual(["github push main"]);
      await expect(exec("git", ["fetch", "origin"])).rejects.toThrow("a call no test expects");

      state.repositories.length = 0;
      expect(await exec("git", heads, { quiet: true })).toMatchObject({
        code: 128,
        stderr: expect.stringContaining("Repository not found."),
      });
    },
  );

  it("let git reach no origin that is not on GitHub, and no other remote", async () => {
    const folder = committedApp();
    for (const origin of ["https://gitlab.com/you/my-app.git", folder, `file://${folder}`]) {
      const { exec } = services({ cwd: committedApp(origin) });
      await expect(exec("git", push)).rejects.toThrow("a call no test expects: git");
      await expect(exec("git", heads)).rejects.toThrow("a call no test expects: git");
    }
    const cwd = committedApp(ORIGIN);
    git(cwd, "remote", "add", "other", folder);
    const { exec } = services({ cwd, repositories: [{ name: "you/my-app" }] });
    await expect(exec("git", [...AS_GH, "push", "other", "origin"])).rejects.toThrow("no test");
    git(cwd, "remote", "set-url", "--push", "origin", folder);
    await expect(exec("git", push)).rejects.toThrow("no test");

    // Git reads from the first of two addresses, and pushes to both.
    const both = committedApp(ORIGIN);
    git(both, "remote", "set-url", "--add", "origin", "https://github.com/you/other-app.git");
    const on = services({ cwd: both, repositories: [{ name: "you/my-app" }] });
    expect((await on.exec("git", heads)).stdout).toContain("refs/heads/main");
    await expect(on.exec("git", push)).rejects.toThrow("no test");
  });

  it("refuse Git over https when it does not sign in as gh", async () => {
    const cwd = committedApp(ORIGIN);
    const { exec } = services({ cwd, repositories: [{ name: "you/my-app" }] });
    expect((await exec("git", ["ls-remote", "--heads", "origin"])).code).toBe(128);
  });

  it("answer for GitHub as gh does, for a repository there is not and when it cannot ask", async () => {
    const { exec, state } = services({
      repositories: [{ name: "you/my-app", branches: ["a", "b"] }],
    });
    const ask = (path: string) => exec("gh", ["api", path], { quiet: true });
    expect(JSON.parse((await ask("repos/You/My-App/branches")).stdout)).toEqual([
      { name: "a" },
      { name: "b" },
    ]);
    expect(await ask("repos/you/other")).toMatchObject({
      code: 1,
      stderr: "gh: Not Found (HTTP 404)\n",
    });
    state.githubFails = "error connecting to api.github.com";
    expect(await ask("repos/you/my-app")).toEqual({
      stdout: "",
      stderr: "error connecting to api.github.com\n",
      code: 1,
    });
  });

  it("connect a project as Vercel's tool does, in place of what it is connected to", async () => {
    const cwd = linkedApp();
    const projects = [{ name: "my-app", ...CONNECTED }];
    const on = services({ cwd, projects, repositories: [{ name: "you/other-app" }] });
    const connect = async (...address: string[]) =>
      (await on.exec("vercel", ["git", "connect", ...address, "--yes"])).code;
    const link = () => on.state.projects[0]?.link?.repo;
    // It is connected to that one already.
    expect(await connect()).toBe(1);
    expect(await connect("git@github.com:you/other-app.git")).toBe(0);
    expect(link()).toBe("other-app");
    expect(on.changes).toEqual(["vercel connect you/other-app"]);

    git(cwd, "remote", "add", "upstream", "https://github.com/acme/other-app.git");
    expect(await connect()).toBe(1);
    expect(link()).toBe("other-app");

    on.state.vercelSeesRepository = false;
    const args = ["git", "connect", ORIGIN, "--yes"];
    expect(await on.exec("vercel", args, { quiet: true })).toEqual({
      stdout: "",
      stderr: "✗ Couldn't find Git repository https://github.com/you/my-app.\n",
      code: 1,
    });
    expect(link()).toBeUndefined();
  });

  it("answer a call that names no account only when there is one", async () => {
    expect(await projects({})).toEqual(["my-app"]);
    expect(await projects({ personal: true, teams: [] })).toEqual(["my-app"]);
    expect(await projects({ teams: TEAMS })).toBe(1);
    expect(await projects({ personal: true })).toBe(1);
  });

  it("reach the personal account by its username, and none where there is none", async () => {
    const inPersonal = [{ name: "my-app", accountId: "user_1" }];
    expect(await projects({ personal: true, projects: inPersonal }, "--scope", "acme")).toEqual([
      "my-app",
    ]);
    expect(await projects({ personal: true }, "--scope", "acme")).toEqual([]);
    expect(await projects({ personal: true }, "--scope", "other")).toBe(1);
    expect(await projects({}, "--scope", "acme")).toBe(1);
  });

  it("add a variable as Vercel does, and refuse it as Vercel does", async () => {
    const on = services({ cwd: linkedApp(), projects: [{ name: "my-app" }] });
    const add = (name: string, stored: string, quiet = true) =>
      on.exec("vercel", ["env", "add", name, "--environment", "production", stored, "--yes"], {
        input: `value-of-${name}`,
        quiet,
      });
    expect(await add("NEXT_PUBLIC_A", "--sensitive")).toMatchObject({
      code: 2,
      stderr: expect.stringContaining("`NEXT_PUBLIC_A` cannot be a Secret"),
    });
    expect((await add("NEXT_PUBLIC_A", "--no-sensitive")).code).toBe(0);
    expect(await add("NEXT_PUBLIC_A", "--no-sensitive")).toMatchObject({
      code: 1,
      stderr: expect.stringContaining("already exists"),
    });
    expect(await add("B", "--sensitive", false)).toEqual({ stdout: "\n", code: 0 });
    expect(on.secrets).toEqual(["value-of-NEXT_PUBLIC_A", "value-of-B"]);
  });

  it("deploy every file of a folder but its link and Git's, and none without a link", async () => {
    const cwd = linkedApp();
    writeFiles(cwd, { "notes.txt": "" });
    const on = services({ projects: [{ name: "my-app" }] });
    const deploy = (folder: string) =>
      on.exec("vercel", ["deploy", "--prod", "--yes", "--cwd", folder]);
    expect((await deploy(committedApp())).code).toBe(1);
    expect(on.state.uploads).toEqual([]);

    // What it says of its progress is on the screen, and not in what comes back.
    expect(await deploy(cwd)).toEqual({ stdout: "https://my-app-abc123.vercel.app\n", code: 0 });
    const ignored = [".env", "node_modules/next/index.js", "notes.txt"];
    const files = [...git(cwd, "ls-files").split("\n"), ...ignored].sort();
    expect(on.state.uploads).toEqual([files]);
    expect(on.state.deployments).toMatchObject([{ state: "READY", target: "production" }]);
    expect(on.changes).toEqual(["vercel deploy my-app"]);
  });

  it("give the newest deployment, of the target when one is asked for", async () => {
    const { exec, state } = services({ projects: [{ name: "my-app" }] });
    for (const [uid, target] of [
      ["dpl_1", "production"],
      ["dpl_2", "production"],
      ["dpl_3", null],
    ] as const) {
      const at = { url: `${uid}.vercel.app`, inspectorUrl: "", projectId: "prj_1" };
      state.deployments.push({ uid, target, state: "READY", ...at });
    }
    const newest = async (filter: string) => {
      const path = `/v6/deployments?projectId=prj_1${filter}&limit=1`;
      const { stdout } = await exec("vercel", ["api", path, "--raw"]);
      return JSON.parse(stdout).deployments.map((d: { uid: string }) => d.uid);
    };
    expect(await newest("&target=production")).toEqual(["dpl_2"]);
    expect(await newest("")).toEqual(["dpl_3"]);
    expect(await newest("&state=BUILDING")).toEqual([]);
  });

  it("make one admin, in production's database once a build has made its tables", async () => {
    const cwd = linkedApp();
    const neonProjects = [{ name: "my-app", branches: ["main", "seed"] }];
    const on = services({ cwd, projects: [{ name: "my-app" }], neonProjects });
    const url = async (branch: string) => {
      const args = ["connection-string", branch, "--pooled", "--project-id", "p-1"];
      return (await on.exec("neon", args)).stdout.trim();
    };
    const urls = { main: await url("br-p-1-1"), seed: await url("br-p-1-2") };
    const admin = (DATABASE_URL: string | undefined, args: string[], opened = "1") =>
      on.exec("pnpm", ["exec", "stack", "user:first-admin", ...args], {
        env: { DATABASE_URL, ALLOW_REMOTE_DATABASE: opened },
      });
    expect((await admin(urls.main, ["--check"])).code).toBe(1);

    writeFiles(cwd, { "drizzle/meta/_journal.json": JSON.stringify({ entries: [{}, {}] }) });
    const deploy = () => on.exec("vercel", ["deploy", "--prod", "--yes", "--cwd", cwd]);
    expect((await deploy()).code).toBe(1);
    const add = ["env", "add", "DATABASE_URL", "--environment", "production", "--sensitive"];
    await on.exec("vercel", [...add, "--yes"], { input: urls.main });
    expect((await deploy()).code).toBe(0);
    expect(on.state.neonProjects[0]?.branches.map((b) => b.migrations)).toEqual([2, undefined]);

    const refused = [admin(urls.seed, ["--check"]), admin(urls.main, ["--check"], "")];
    refused.push(admin(undefined, ["you@example.com"]), admin(urls.seed, ["you@example.com"]));
    for (const { code } of await Promise.all(refused)) expect(code).toBe(1);

    const lastLine = async (...args: string[]) =>
      (await admin(urls.main, args)).stdout.trim().split("\n").at(-1);
    expect(await lastLine("--check")).toBe("no");
    expect(await lastLine("you@example.com")).toContain("you@example.com");
    expect(await lastLine("--check")).toBe("yes");
    await lastLine("other@example.com");
    expect(on.state.neonProjects[0]?.branches[0]?.admins).toEqual(["you@example.com"]);
    expect(on.changes.slice(-1)).toEqual(["neon admin you@example.com"]);
  });

  it("cut the seed branch once, in the project the folder is linked to", async () => {
    const cwd = linkedApp();
    const neonProjects = ["other-app", "my-app"].map((name) => ({ name, branches: ["main"] }));
    const on = services({ cwd, neonProjects });
    const seed = (env = {}) => on.exec("pnpm", ["exec", "stack", "neon", "seed"], { env });
    expect((await seed()).code).toBe(1);
    writeFiles(cwd, { ".neon": JSON.stringify({ projectId: "p-2" }) });
    expect((await seed({ NEON_PROJECT_ID: "p-1" })).code).toBe(1);
    expect((await seed()).code).toBe(0);
    expect((await seed()).code).toBe(1);
    const branches = on.state.neonProjects.map((p) => p.branches.map(({ name }) => name));
    expect(branches).toEqual([["main"], ["main", "seed"]]);
  });
});
