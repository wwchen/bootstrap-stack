import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const repo = fileURLToPath(new URL("../../../", import.meta.url));
const copierYml = readFileSync(join(repo, "copier.yml"), "utf8");

/** Every `_tasks` entry, in order, as Copier runs it. */
const tasks = (copierYml.split("\n_tasks:\n")[1] ?? "")
  .split(/\n(?=\S)/)[0]
  ?.split("\n")
  .filter((line) => /^\s+- /.test(line))
  .map((line) => line.replace(/^\s+- /, ""));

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

describe("Copier's tasks", () => {
  // After the install: move the app onto the suite's packages, generate any stack table's migration, then refresh the marked blocks.
  it("run in order: git init, install, migrate-suite, db:upgrade, sync-blocks", () => {
    expect(tasks).toEqual([
      gitInitTask,
      "pnpm install",
      "pnpm exec stack migrate-suite --expect {{ stack_version }}",
      "pnpm exec stack db:upgrade",
      "pnpm exec stack sync-blocks",
    ]);
  });
});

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

/** Copier as render-example.mjs runs it: from `uvx` when uv is installed, else `copier` on PATH; undefined when neither is. */
const copier = ((): [string, string[]] | undefined => {
  if (spawnSync("uv", ["--version"], { stdio: "ignore" }).status === 0) {
    return ["uvx", ["--from", "copier==9.19.1", "copier"]];
  }
  if (spawnSync("copier", ["--version"], { stdio: "ignore" }).status === 0) return ["copier", []];
  return undefined;
})();

describe("copier update and the app's own drizzle/ and stack.config.ts", () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  const env = {
    ...process.env,
    GIT_AUTHOR_NAME: "test",
    GIT_AUTHOR_EMAIL: "test@example.com",
    GIT_COMMITTER_NAME: "test",
    GIT_COMMITTER_EMAIL: "test@example.com",
  };
  const sh = (cwd: string, command: string, args: string[]) => {
    const result = spawnSync(command, args, { cwd, env, encoding: "utf8" });
    expect(result.status, `${command} ${args.join(" ")}\n${result.stderr}`).toBe(0);
  };
  const commit = (cwd: string, tag?: string) => {
    sh(cwd, "git", ["add", "-A"]);
    sh(cwd, "git", ["commit", "-q", "-m", "commit"]);
    if (tag) sh(cwd, "git", ["tag", tag]);
  };
  const runCopier = (cwd: string, args: string[]) => {
    const [bin, prefix] = copier as [string, string[]];
    sh(cwd, bin, [...prefix, ...args, "--trust", "--skip-tasks", "--defaults", "--quiet"]);
  };
  /** Every file under `dir`, path and text. */
  const files = (dir: string) =>
    readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name))
      .sort()
      .map((path) => [relative(dir, path), readFileSync(path, "utf8")]);

  // `drizzle/` is the app's own migration history: a new template migration written into it would be an orphan beside the app's own, and `stack db:upgrade` generates a stack table's change there instead. `stack.config.ts` is the app's own composition of packages.
  it.skipIf(!copier)("never writes into them on update; a new app gets the template's", () => {
    const template = mkdtempSync(join(tmpdir(), "copier-template-"));
    const apps = mkdtempSync(join(tmpdir(), "copier-apps-"));
    dirs.push(template, apps);
    cpSync(join(repo, "copier.yml"), join(template, "copier.yml"));
    cpSync(join(repo, "template"), join(template, "template"), { recursive: true });
    sh(template, "git", ["init", "-q", "-b", "main"]);
    commit(template, "v0.0.1");

    const app = join(apps, "app");
    const data = ["--data", "app_name=Test", "--data", "stack_version=workspace:*"];
    runCopier(apps, ["copy", "--vcs-ref", "v0.0.1", ...data, template, app]);
    const before = files(join(app, "drizzle"));
    expect(before.map(([file]) => file)).toContain("meta/_journal.json");
    expect(readFileSync(join(app, "stack.config.ts"), "utf8")).toContain("defineStack(");
    const composition = "// this app's own composition\n";
    writeFileSync(join(app, "stack.config.ts"), composition);
    sh(app, "git", ["init", "-q", "-b", "main"]);
    commit(app);

    // The next release: a new migration, its snapshot and journal entry, and a new file elsewhere.
    const next = join(template, "template");
    writeFileSync(join(next, "drizzle/9999_next.sql"), "SELECT 1;\n");
    writeFileSync(join(next, "drizzle/meta/9999_snapshot.json"), "{}\n");
    writeFileSync(join(next, "drizzle/meta/_journal.json"), "{}\n");
    writeFileSync(join(next, "src/added.ts"), "export {};\n");
    writeFileSync(join(next, "stack.config.ts"), "// the template's next composition\n");
    commit(template, "v0.0.2");

    runCopier(app, ["update", "--vcs-ref", "v0.0.2"]);
    expect(existsSync(join(app, "src/added.ts"))).toBe(true);
    expect(files(join(app, "drizzle"))).toEqual(before);
    expect(readFileSync(join(app, "stack.config.ts"), "utf8")).toBe(composition);

    const fresh = join(apps, "fresh");
    runCopier(apps, ["copy", "--vcs-ref", "v0.0.2", ...data, template, fresh]);
    expect(existsSync(join(fresh, "drizzle/9999_next.sql"))).toBe(true);
    expect(readFileSync(join(fresh, "stack.config.ts"), "utf8")).toBe(
      "// the template's next composition\n",
    );
  });
});
