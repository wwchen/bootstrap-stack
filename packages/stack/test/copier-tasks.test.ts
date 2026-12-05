import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const repo = fileURLToPath(new URL("../../../", import.meta.url));
const copierYml = readFileSync(join(repo, "copier.yml"), "utf8");

/** A `_tasks` entry: a shell command, or a command and the condition Copier runs it under. */
type CopierTask = string | { command: string; when: string };

/** Every `_tasks` entry, in order, as Copier runs it. */
const tasks = (() => {
  const block = (copierYml.split("\n_tasks:\n")[1] ?? "").split(/\n(?=\S)/)[0] ?? "";
  const entries: CopierTask[] = [];
  for (const line of block.split("\n")) {
    const item = line.match(/^ {2}- (.*)$/)?.[1];
    const command = item?.match(/^command: (.*)$/)?.[1];
    const when = line.match(/^ {4}when: "(.*)"$/)?.[1];
    const last = entries.at(-1);
    if (item !== undefined) entries.push(command === undefined ? item : { command, when: "" });
    else if (when !== undefined && typeof last === "object") last.when = when;
  }
  return entries;
})();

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
  // After the install: move the app onto this release, generate any stack table's migration (with a database), then refresh the marked blocks.
  it("run in order: git init, install, stack-upgrade, db:upgrade with a database, sync", () => {
    expect(tasks).toEqual([
      gitInitTask,
      "pnpm install",
      "pnpm dlx @wwchen/stack-upgrade@{{ stack_version }}",
      { command: "pnpm exec stack db:upgrade", when: "{{ database }}" },
      "pnpm exec stack sync",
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

/** The Python Copier runs in, as `copier`'s own: its `pathspec` is the one that matches `_skip_if_exists`. */
const copierPython = ((): [string, string[]] | undefined => {
  if (!copier) return undefined;
  const [bin, prefix] = copier;
  if (bin === "uvx") return ["uvx", [...prefix.slice(0, -1), "python"]];
  const path = spawnSync("sh", ["-c", "command -v copier"], { encoding: "utf8" }).stdout.trim();
  const shebang = readFileSync(path, "utf8")
    .split("\n")[0]
    ?.match(/^#!(\S+)/)?.[1];
  return shebang ? [shebang, []] : undefined;
})();

/** Every `_skip_if_exists` entry, as `copier.yml` writes it. */
const skipIfExists = ((copierYml.split("\n_skip_if_exists:\n")[1] ?? "").split(/\n(?=\S)/)[0] ?? "")
  .split("\n")
  .map((line) => line.match(/^ {2}- (.*)$/)?.[1])
  .filter((entry): entry is string => entry !== undefined);

describe.skipIf(!copierPython)("Copier's _skip_if_exists", () => {
  // Copier matches each entry as a gitignore pattern, where `[provider]` is a character class: an entry naming a path with brackets must escape them, or it skips nothing and an update overwrites the app's file.
  it("matches the path each literal entry names, under Copier's own matcher", () => {
    const literal = skipIfExists.filter((entry) => !entry.includes("*") && !entry.includes("{%"));
    expect(literal).toContain("src/lib/connections.ts");
    const script = [
      "import json, sys",
      "from pathspec import PathSpec",
      "from copier._main import _pathspec_pattern",
      "entries = json.loads(sys.argv[1])",
      "print(json.dumps([e for e in entries if not PathSpec.from_lines(_pathspec_pattern, [e]).match_file(e.replace('\\\\', ''))]))",
    ].join("\n");
    const [bin, prefix] = copierPython as [string, string[]];
    const result = spawnSync(bin, [...prefix, "-c", script, JSON.stringify(literal)], {
      encoding: "utf8",
    });
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual([]);
  });
});

/** Every file under `dir`, path and text. */
const files = (dir: string) =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .sort()
    .map((path) => [relative(dir, path), readFileSync(path, "utf8")]);

/** Git with an author, for the template's and the app's commits. */
const gitEnv = {
  ...process.env,
  GIT_AUTHOR_NAME: "test",
  GIT_AUTHOR_EMAIL: "test@example.com",
  GIT_COMMITTER_NAME: "test",
  GIT_COMMITTER_EMAIL: "test@example.com",
};
/** Runs `command` in `cwd` and expects it to succeed. */
const sh = (cwd: string, command: string, args: string[]) => {
  const result = spawnSync(command, args, { cwd, env: gitEnv, encoding: "utf8" });
  expect(result.status, `${command} ${args.join(" ")}\n${result.stderr}`).toBe(0);
};
const commit = (cwd: string, tag?: string) => {
  sh(cwd, "git", ["add", "-A"]);
  sh(cwd, "git", ["commit", "-q", "-m", "commit"]);
  if (tag) sh(cwd, "git", ["tag", tag]);
};
/** Copier with its tasks skipped and every unanswered question at its default. */
const runCopier = (cwd: string, args: string[]) => {
  const [bin, prefix] = copier as [string, string[]];
  sh(cwd, bin, [...prefix, ...args, "--trust", "--skip-tasks", "--defaults", "--quiet"]);
};
/** A git repository in a fresh directory holding the template's files, `copier.yml` as given, committed and tagged `tag`. */
const templateRepo = (yml: string, tag: string) => {
  const template = mkdtempSync(join(tmpdir(), "copier-template-"));
  writeFileSync(join(template, "copier.yml"), yml);
  cpSync(join(repo, "template"), join(template, "template"), { recursive: true });
  sh(template, "git", ["init", "-q", "-b", "main"]);
  commit(template, tag);
  return template;
};

describe("copier update and the app's own drizzle/ and stack.config.ts", () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  // `drizzle/` is the app's own migration history: a new template migration written into it would be an orphan beside the app's own, and `stack db:upgrade` generates a stack table's change there instead. `stack.config.ts` is the app's own composition of packages.
  it.skipIf(!copier)("never writes into them on update; a new app gets the template's", () => {
    const template = templateRepo(copierYml, "v0.0.1");
    const apps = mkdtempSync(join(tmpdir(), "copier-apps-"));
    dirs.push(template, apps);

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

// The question's default is no: an app made before it was asked has no `connections` answer, and the copier-update workflow's `copier update --defaults` must not give it connected accounts' files.
describe("copier update of an app made before the connections question", () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it.skipIf(!copier)(
    "default to no connections, so an update of an app made before the question gains nothing",
    () => {
      // The template without the question: its answers file holds no `connections` key.
      const before = copierYml.replace(/\nconnections:\n[\s\S]*?\n(?=\S)/, "\n");
      expect(before).not.toBe(copierYml);
      const template = templateRepo(before, "v0.0.1");
      const apps = mkdtempSync(join(tmpdir(), "copier-apps-"));
      dirs.push(template, apps);

      const app = join(apps, "app");
      const data = {
        app_name: "Test",
        stack_version: "workspace:*",
        database: true,
        sign_in: true,
        mail: true,
      };
      const answers = Object.entries(data).flatMap(([key, value]) => ["--data", `${key}=${value}`]);
      runCopier(apps, ["copy", "--vcs-ref", "v0.0.1", ...answers, template, app]);
      expect(readFileSync(join(app, ".copier-answers.yml"), "utf8")).not.toContain("connections");
      sh(app, "git", ["init", "-q", "-b", "main"]);
      commit(app);
      const pkg = readFileSync(join(app, "package.json"), "utf8");
      const schema = readFileSync(join(app, "src/db/schema.ts"), "utf8");

      writeFileSync(join(template, "copier.yml"), copierYml);
      commit(template, "v0.0.2");
      runCopier(app, ["update", "--vcs-ref", "v0.0.2"]);

      for (const path of CONNECTIONS_FILES) expect(existsSync(join(app, path)), path).toBe(false);
      expect(readFileSync(join(app, "package.json"), "utf8")).toBe(pkg);
      expect(readFileSync(join(app, "src/db/schema.ts"), "utf8")).toBe(schema);
    },
  );
});

/** What an app gets with connected accounts: its starter files. */
const CONNECTIONS_FILES = [
  "src/lib/connections.ts",
  "src/app/api/connections/[provider]/start/route.ts",
  "src/app/api/connections/[provider]/callback/route.ts",
  "tests/integration/connections.test.ts",
];

/** The answers that choose an app's packages. Sign-in needs the database and sends mail, and connected accounts need sign-in, so these five sets are every app the questions can make. */
type Packages = { database: boolean; sign_in: boolean; mail: boolean; connections: boolean };

describe.skipIf(!copier)("the template's answers", () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  /** Copier on the working tree's template with these answers, into a fresh directory, its tasks skipped, as `render-example.mjs` runs it. */
  const copy = (data: Record<string, string | boolean>) => {
    const dir = mkdtempSync(join(tmpdir(), "copier-answers-"));
    dirs.push(dir);
    const app = join(dir, "app");
    const [bin, prefix] = copier as [string, string[]];
    const answers = Object.entries(data).flatMap(([key, value]) => ["--data", `${key}=${value}`]);
    const args = ["copy", "--defaults", "--trust", "--skip-tasks", "--quiet", "--vcs-ref", "HEAD"];
    const result = spawnSync(bin, [...prefix, ...args, ...answers, repo, app], {
      cwd: repo,
      encoding: "utf8",
    });
    return { app, result };
  };

  /** The rendered app's directory. */
  const render = (data: Record<string, string | boolean>) => {
    const { app, result } = copy(data);
    expect(result.status, result.stderr).toBe(0);
    return app;
  };

  /** What an app gets with each package: its scaffold-once files, its dependencies and its scripts. */
  const DATABASE_FILES = ["src/lib/db.ts", "src/db/schema.ts", "drizzle.config.ts", "db/seed.ts"];
  const DATABASE_DEPENDENCIES = [
    "@wwchen/stack-db",
    "drizzle-orm",
    "pg",
    "@electric-sql/pglite",
    "@electric-sql/pglite-socket",
    "drizzle-kit",
  ];
  const DATABASE_SCRIPTS = ["db:generate", "db:migrate", "neon:seed"];
  const SIGN_IN_FILES = [
    "src/lib/auth.ts",
    "src/app/(auth)/sign-in/page.tsx",
    "stack.config.ts",
    "tests/unit/proxy.test.ts",
    "tests/integration/user-create.test.ts",
  ];
  /** The template's migration history: sign-in's tables. */
  const history = join(repo, "template/drizzle");

  /** Asserts the rendered app holds exactly what `packages` chooses. */
  const expectApp = (app: string, packages: Packages) => {
    const has = (path: string) => existsSync(join(app, path));
    const text = (path: string) => readFileSync(join(app, path), "utf8");
    const pkg = JSON.parse(text("package.json"));
    const dependencies = { ...pkg.dependencies, ...pkg.devDependencies };

    for (const path of DATABASE_FILES) expect(has(path), path).toBe(packages.database);
    for (const path of SIGN_IN_FILES) expect(has(path), path).toBe(packages.sign_in);
    expect(has("src/lib/mail.ts"), "src/lib/mail.ts").toBe(packages.mail);
    for (const path of CONNECTIONS_FILES) expect(has(path), path).toBe(packages.connections);

    expect(dependencies["@wwchen/stack"]).toBeDefined();
    expect(dependencies["@wwchen/stack-infra"]).toBeDefined();
    for (const name of DATABASE_DEPENDENCIES) {
      expect(name in dependencies, name).toBe(packages.database);
    }
    expect("@wwchen/stack-auth" in dependencies).toBe(packages.sign_in);
    expect("@wwchen/stack-notify" in dependencies).toBe(packages.mail);
    expect("@wwchen/stack-connections" in dependencies).toBe(packages.connections);
    for (const name of DATABASE_SCRIPTS) expect(name in pkg.scripts, name).toBe(packages.database);
    expect(pkg.scripts.dev).toBe(packages.database ? "stack with-neon next dev" : "next dev");

    // A signed-in shell with sign-in, a plain one without.
    for (const path of ["src/app/(app)/layout.tsx", "src/app/(app)/page.tsx"]) {
      expect(text(path).includes("requireSession"), path).toBe(packages.sign_in);
    }
    expect(text("src/components/app-icons.ts").includes('"log-out"')).toBe(packages.sign_in);
    const routes = text("tests/integration/routes.test.ts");
    expect(routes.includes('describe("the sign-in action"')).toBe(packages.sign_in);
    if (packages.database) {
      expect(text("src/db/schema.ts").includes("authTables")).toBe(packages.sign_in);
      const table = "connectionTable(appUser)";
      expect(text("src/db/schema.ts").includes(table)).toBe(packages.connections);
      expect(text("db/seed.ts").includes("appUser")).toBe(packages.sign_in);
    }

    // `drizzle/` with a database: with sign-in, the template's history of its tables as the template holds it; without, an empty journal in the template's version and dialect, which `drizzle-kit migrate` runs and `db:generate` writes the first migration into.
    expect(has("drizzle"), "drizzle").toBe(packages.database);
    if (packages.database && packages.sign_in) {
      const template = files(history).filter(([path]) => !path?.endsWith(".jinja"));
      expect(files(join(app, "drizzle"))).toEqual(template);
    } else if (packages.database) {
      const { version, dialect } = JSON.parse(
        readFileSync(join(history, "meta/_journal.json"), "utf8"),
      );
      expect(files(join(app, "drizzle")).map(([path]) => path)).toEqual(["meta/_journal.json"]);
      expect(JSON.parse(text("drizzle/meta/_journal.json"))).toEqual({
        version,
        dialect,
        entries: [],
      });
    }

    // Every stack package a rendered file imports is one package.json lists.
    const sources = readdirSync(app, { recursive: true, encoding: "utf8" }).filter((file) =>
      /\.(ts|tsx|mjs)$/.test(file),
    );
    for (const file of sources) {
      for (const [, name] of text(file).matchAll(/from "(@wwchen\/stack(?:-[a-z]+)?)[/"]/g)) {
        expect(dependencies[name as string], `${file} imports ${name}`).toBeDefined();
      }
    }
  };

  // The copier-update workflow updates an app with `--defaults`, and an app whose answers name none of these questions has every package: the defaults must render it whole.
  it("default to a database, sign-in and mail", () => {
    const app = render({});
    expectApp(app, { database: true, sign_in: true, mail: true, connections: false });
    const answers = readFileSync(join(app, ".copier-answers.yml"), "utf8");
    expect(answers).toContain("\ndatabase: true\n");
    expect(answers).toContain("\nsign_in: true\n");
  });

  // The questions never offer these (sign-in is asked only with a database, and mail only without sign-in), so only `--data` can: each is refused, naming the fix, and nothing is rendered.
  it("refuse sign-in without a database or without mail", () => {
    const refusals: [Record<string, boolean>, string][] = [
      [{ database: false, sign_in: true }, "Sign-in keeps its users in the database"],
      [{ sign_in: true, mail: false }, "Sign-in mails its links"],
    ];
    for (const [data, reason] of refusals) {
      const { app, result } = copy(data);
      expect(result.status, JSON.stringify(data)).not.toBe(0);
      expect(result.stderr).toContain(reason);
      expect(existsSync(app)).toBe(false);
    }
  });

  // Connected accounts are asked only with sign-in, so only `--data` can ask for them without it.
  it("refuse connections without sign-in", () => {
    const { app, result } = copy({ connections: true, sign_in: false });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain(
      "Connected accounts belong to signed-in people: answer sign_in yes, or connections no.",
    );
    expect(existsSync(app)).toBe(false);
  });

  const sets: Packages[] = [
    { database: true, sign_in: true, mail: true, connections: true },
    { database: true, sign_in: true, mail: true, connections: false },
    { database: true, sign_in: false, mail: false, connections: false },
    { database: false, sign_in: false, mail: true, connections: false },
    { database: false, sign_in: false, mail: false, connections: false },
  ];
  for (const packages of sets) {
    const name = Object.entries(packages)
      .map(([key, on]) => `${on ? "" : "no "}${key}`)
      .join(", ");
    it(`render ${name} with exactly those packages`, () => {
      expectApp(render({ app_name: "Test", stack_version: "workspace:*", ...packages }), packages);
    });
  }

  // The `connection` table's migration is not in the template's `drizzle/`, which every app with sign-in shares: Copier's `stack db:upgrade` task generates it on copy, into the new app's own history. A rendered app cannot install `workspace:*` outside this workspace, so it runs that task on `examples/basic`'s installed packages.
  const installed = join(repo, "examples/basic/node_modules");
  it.skipIf(!existsSync(installed))(
    "run db:upgrade on copy, generating the connection migration",
    () => {
      const app = render({ app_name: "Test", stack_version: "workspace:*", connections: true });
      symlinkSync(installed, join(app, "node_modules"), "dir");
      const task = tasks.find((t) => typeof t === "object" && t.command.includes("db:upgrade"));
      expect(task).toEqual({ command: "pnpm exec stack db:upgrade", when: "{{ database }}" });
      const result = spawnSync("sh", ["-c", (task as { command: string }).command], {
        cwd: app,
        encoding: "utf8",
        env: { ...process.env, NODE_ENV: "test" },
      });
      expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);

      const generated = readdirSync(join(app, "drizzle")).filter((f) =>
        /^\d+_stack_.*\.sql$/.test(f),
      );
      const history = readdirSync(join(repo, "template/drizzle")).filter((f) => f.endsWith(".sql"));
      const added = generated.filter((f) => !history.includes(f));
      expect(added).toHaveLength(1);
      expect(readFileSync(join(app, "drizzle", added[0] as string), "utf8")).toContain(
        'CREATE TABLE "connection"',
      );
    },
  );
});
