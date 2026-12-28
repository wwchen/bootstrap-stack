import { describe, expect, it } from "vitest";
import { committedApp, linkedApp, writeFiles } from "./helpers/launch.ts";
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
});
