import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const copierYml = readFileSync(
  fileURLToPath(new URL("../../../copier.yml", import.meta.url)),
  "utf8",
);

/** The `_tasks` entry that initialises git, exactly as Copier runs it (a shell command). */
const gitInitTask = (() => {
  const line = copierYml.split("\n").find((l) => /^\s+- git .*git init/.test(l));
  if (!line) throw new Error("copier.yml has no git init task");
  return line.replace(/^\s+- /, "");
})();

const run = (cwd: string) =>
  spawnSync("sh", ["-c", gitInitTask], {
    cwd,
    encoding: "utf8",
    // A bare environment: no user git config decides the default branch.
    env: { PATH: process.env.PATH ?? "", NODE_ENV: "test", HOME: cwd, GIT_CONFIG_NOSYSTEM: "1" },
  });

const git = (cwd: string, ...args: string[]) =>
  spawnSync("git", args, { cwd, encoding: "utf8" }).stdout.trim();

describe("Copier's git init task", () => {
  const dirs: string[] = [];
  const fresh = () => {
    const dir = mkdtempSync(join(tmpdir(), "copier-task-"));
    dirs.push(dir);
    return dir;
  };
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it("makes a new app a git repository on main", () => {
    const app = fresh();
    expect(run(app).status).toBe(0);
    expect(existsSync(join(app, ".git"))).toBe(true);
    expect(git(app, "symbolic-ref", "HEAD")).toBe("refs/heads/main");
  });

  it("leaves an app inside an existing repository alone, and runs again as a no-op", () => {
    const repo = fresh();
    expect(run(repo).status).toBe(0);
    const app = join(repo, "apps", "web");
    mkdirSync(app, { recursive: true });
    expect(run(app).status).toBe(0);
    expect(existsSync(join(app, ".git"))).toBe(false);
    expect(run(repo).status).toBe(0);
  });
});
