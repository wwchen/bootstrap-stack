import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { runCli } from "../src/cli/index.ts";

// The litmus: an app of only the packages every app lists, the core, infra and fe (`examples/minimal`, the template rendered with no database, sign-in or mail) builds, deploys and checks clean. Its existence is the point: the core works with no optional package. The tests drive the real CLI in-process over the rendered examples and never write into them.

const examples = fileURLToPath(new URL("../../../examples/", import.meta.url));
const minimal = `${examples}minimal`;
const basic = `${examples}basic`;

const rendered = (dir: string) => {
  expect(existsSync(`${dir}/package.json`), `${dir} is missing: run \`pnpm example\``).toBe(true);
};

type Call = { command: string; args: string[] };

/** The CLI in `cwd`: every `exec` is recorded and answered by `answer`, every output line kept. */
async function stack(
  cwd: string,
  argv: string[],
  opts: {
    env?: Record<string, string>;
    answer?(command: string, args: string[]): { stdout: string; code: number };
  } = {},
) {
  const calls: Call[] = [];
  const out: string[] = [];
  const err: string[] = [];
  const code = await runCli(argv, {
    cwd,
    env: opts.env ?? {},
    exec: async (command, args) => {
      calls.push({ command, args });
      return opts.answer?.(command, args) ?? { stdout: "", code: 0 };
    },
    log: (m) => out.push(m),
    error: (m) => err.push(m),
  });
  return { code, calls, out, err };
}

const temps: string[] = [];
afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A copy of a rendered example in a temp directory, sharing its installed packages. */
function copyOf(source: string): string {
  rendered(source);
  const dir = mkdtempSync(join(tmpdir(), "litmus-"));
  temps.push(dir);
  cpSync(source, dir, {
    recursive: true,
    filter: (path) => !/\/(node_modules|\.next)$/.test(path),
  });
  symlinkSync(`${source}/node_modules`, `${dir}/node_modules`);
  return dir;
}

/** Every file under `dir` (but its installed packages), by path, with its bytes. */
function snapshot(dir: string): Map<string, string> {
  const files = new Map<string, string>();
  const walk = (current: string) => {
    for (const name of readdirSync(current)) {
      if (name === "node_modules") continue;
      const path = join(current, name);
      if (statSync(path).isDirectory()) walk(path);
      else files.set(relative(dir, path), readFileSync(path, "utf8"));
    }
  };
  walk(dir);
  return files;
}

const records = (dir: string) =>
  JSON.parse(readFileSync(`${dir}/stack.files.json`, "utf8")).files as Record<string, string>;

const NEXT_BUILD = { command: "pnpm", args: ["exec", "next", "build"] };

describe("an app of the core, infra and fe alone", () => {
  it.each(["preview", "production"])(
    "vercel-build on %s runs next build and nothing before it",
    async (environment) => {
      rendered(minimal);
      const run = await stack(minimal, ["vercel-build"], { env: { VERCEL_ENV: environment } });
      expect(run.err).toEqual([]);
      expect(run.code).toBe(0);
      expect(run.calls).toEqual([NEXT_BUILD]);
    },
  );

  it("stack doctor exits 0 with no database finding", async () => {
    const dir = copyOf(minimal);
    mkdirSync(`${dir}/.vercel`);
    writeFileSync(`${dir}/.vercel/project.json`, JSON.stringify({ projectId: "prj_app" }));
    const envs = [
      { id: "env_1", key: "CRON_SECRET", type: "encrypted", target: ["production"] },
      { id: "env_2", key: "CRON_SECRET", type: "encrypted", target: ["preview"] },
    ];
    const run = await stack(dir, ["doctor"], {
      answer: (command, args) => {
        if (command !== "vercel" || args[0] !== "api") return { stdout: "", code: 1 };
        const path = args[1] as string;
        if (path.startsWith("/v10/projects/prj_app/env")) {
          return { stdout: JSON.stringify({ envs, pagination: { next: null } }), code: 0 };
        }
        if (path.startsWith("/v9/projects/prj_app")) {
          return { stdout: JSON.stringify({ name: "app", framework: "nextjs" }), code: 0 };
        }
        return { stdout: "", code: 1 };
      },
    });
    expect(run.code).toBe(0);
    expect([...run.out, ...run.err].join("\n")).not.toMatch(/database|DATABASE_URL|migrat/i);
  });

  it("stack check passes", async () => {
    rendered(minimal);
    const run = await stack(minimal, ["check"]);
    expect(run.err).toEqual([]);
    expect(run.code).toBe(0);
    expect(run.out).toEqual(["stack check: all passed"]);
  });

  it("the blocks, .env.example and stack.files.json name no database, sign-in, mail or connected accounts", () => {
    rendered(minimal);
    const absent =
      /@wwchen\/stack-(db|auth|notify|connections)|DATABASE_URL|\.neon|BETTER_AUTH_SECRET|RESEND_API_KEY|TOKEN_ENCRYPTION_KEY/;
    for (const file of [
      "AGENTS.md",
      "CLAUDE.md",
      ".env.example",
      ".gitignore",
      "stack.files.json",
    ]) {
      const path = `${minimal}/${file}`;
      if (existsSync(path)) expect(readFileSync(path, "utf8"), file).not.toMatch(absent);
    }
  });

  it("minimal's CLAUDE.md has the Design system section from fe's block and none from the core's", () => {
    rendered(minimal);
    const text = readFileSync(`${minimal}/CLAUDE.md`, "utf8");
    const block = (owner: string) =>
      text.match(new RegExp(`<!-- Owned by ${owner}:[\\s\\S]*?(?=<!-- Owned by |$)`))?.[0] ?? "";
    expect(text.match(/^## Design system$/gm)).toHaveLength(1);
    expect(block("@wwchen/stack-fe")).toContain("## Design system");
    expect(block("@wwchen/stack")).not.toContain("## Design system");
  });

  it("minimal's .gitignore holds storybook-static inside fe's block", () => {
    rendered(minimal);
    const text = readFileSync(`${minimal}/.gitignore`, "utf8");
    const fe =
      text.match(/# BEGIN:@wwchen\/stack-fe\n([\s\S]*?)# END:@wwchen\/stack-fe/)?.[1] ?? "";
    expect(fe).toContain("storybook-static");
    expect(text.match(/^storybook-static$/gm)).toHaveLength(1);
  });

  it("stack with no command lists no database or user command", async () => {
    rendered(minimal);
    const run = await stack(minimal, []);
    expect(run.code).toBe(2);
    const listed = run.err.join("\n");
    expect(listed).toMatch(/vercel-build {2}\(@wwchen\/stack-infra\)/);
    expect(listed).not.toMatch(/db:|neon|user:|migrate|seed|with-neon|dev-setup/);
  });

  it("stack.files.json names only the core's, infra's and fe's files, each of which exists", () => {
    rendered(minimal);
    const owned = records(minimal);
    expect(Object.keys(owned).length).toBeGreaterThan(0);
    for (const [path, owner] of Object.entries(owned)) {
      expect(["@wwchen/stack", "@wwchen/stack-infra", "@wwchen/stack-fe"], path).toContain(owner);
    }
    for (const path of Object.keys(owned))
      expect(existsSync(`${minimal}/${path}`), path).toBe(true);
  });

  it.each(["next.config.ts", "src/app/api/health/route.ts"])(
    "stack sync refuses %s as an unrecorded file and writes nothing",
    async (path) => {
      const dir = copyOf(minimal);
      const owned = records(dir);
      expect(owned[path], `${path} is owned`).toBeDefined();
      delete owned[path];
      writeFileSync(`${dir}/stack.files.json`, `${JSON.stringify({ files: owned }, null, 2)}\n`);
      const before = snapshot(dir);
      const run = await stack(dir, ["sync"]);
      expect(run.code).toBe(1);
      expect(run.err.join("\n")).toContain(
        `${path} exists and the stack does not own it: move your code out of it or delete it, then run \`stack sync\`.`,
      );
      expect(snapshot(dir)).toEqual(before);
    },
  );
});

// The copier-update workflow of an app made before 0.11 runs `pnpm exec stack sync-blocks` after `copier update`, and the routes test such an app scaffolded runs `stack sync-blocks --check`: both answer as `sync` does.
describe.each([
  ["examples/minimal", minimal],
  ["examples/basic", basic],
])("the previous release's workflow step in %s", (_, example) => {
  it("`stack sync-blocks` succeeds and changes nothing in an app sync has written", async () => {
    const dir = copyOf(example);
    const before = snapshot(dir);
    const run = await stack(dir, ["sync-blocks"]);
    expect(run.err).toEqual([]);
    expect(run.code).toBe(0);
    expect(run.out).toEqual(["stack is up to date"]);
    expect(snapshot(dir)).toEqual(before);
  });

  it("`stack sync-blocks --check` passes", async () => {
    rendered(example);
    const run = await stack(example, ["sync-blocks", "--check"]);
    expect(run.err).toEqual([]);
    expect(run.code).toBe(0);
  });
});

// What the running app reads of these settings is in the generated module, so a change to them reaches the app by `stack sync` alone, and `stack check` fails until it has run.
describe.each([
  [
    "examples/basic",
    basic,
    "authSettings({",
    'authSettings({ signInPath: "/login", publicPaths: ["/about"],',
    ['"/login"', '"/about"'],
  ],
  [
    "examples/minimal",
    minimal,
    "allowedOrigins: {}",
    'allowedOrigins: { images: ["https://images.example.com"] }',
    ['"https://images.example.com"'],
  ],
])("a changed setting in %s", (_, example, was, now, values) => {
  it("fails stack check until stack sync has written src/stack/settings.ts, and changes nothing else", async () => {
    const dir = copyOf(example);
    const config = readFileSync(`${dir}/stack.config.ts`, "utf8");
    expect(config).toContain(was);
    writeFileSync(`${dir}/stack.config.ts`, config.replace(was, now));
    const before = snapshot(dir);

    const stale = await stack(dir, ["check"]);
    expect(stale.code).toBe(1);
    expect(stale.err.join("\n")).toContain("src/stack/settings.ts");

    const synced = await stack(dir, ["sync"]);
    expect(synced.err).toEqual([]);
    expect(synced.code).toBe(0);
    const after = snapshot(dir);
    expect([...after.keys()].sort()).toEqual([...before.keys()].sort());
    const changed = [...after].filter(([path, text]) => before.get(path) !== text);
    expect(changed.map(([path]) => path)).toEqual(["src/stack/settings.ts"]);
    for (const value of values) expect(after.get("src/stack/settings.ts")).toContain(value);

    const current = await stack(dir, ["check"]);
    expect(current.err).toEqual([]);
    expect(current.code).toBe(0);
  });
});

describe("an app with a database", () => {
  it("stack check passes in examples/basic", async () => {
    rendered(basic);
    const run = await stack(basic, ["check"]);
    expect(run.err).toEqual([]);
    expect(run.code).toBe(0);
    expect(run.out).toEqual(["stack check: all passed"]);
  });

  it("in examples/basic, the database's migrate step runs before next build", async () => {
    rendered(basic);
    const run = await stack(basic, ["vercel-build"], {
      env: {
        VERCEL_ENV: "production",
        DATABASE_URL: "postgres://user:pw@ep-litmus-pooler.example.com/db",
        DATABASE_URL_UNPOOLED: "postgres://user:pw@ep-litmus.example.com/db",
      },
    });
    expect(run.err).toEqual([]);
    expect(run.code).toBe(0);
    expect(run.calls.length).toBeGreaterThan(1);
    expect(run.calls.at(-1)).toEqual(NEXT_BUILD);
    expect(run.calls.slice(0, -1).some((c) => c.args.includes("migrate"))).toBe(true);
  });
});
