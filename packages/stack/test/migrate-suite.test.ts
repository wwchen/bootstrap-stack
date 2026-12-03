import { execFileSync, spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { afterEach, describe, expect, it } from "vitest";
import type { CliDeps } from "../src/cli/context.ts";
import { exec, runCli } from "../src/cli/index.ts";
import type { Call } from "./helpers/fake-cli.ts";

const repo = fileURLToPath(new URL("../../../", import.meta.url));
const fixtures = fileURLToPath(new URL("./fixtures/migrate-suite/", import.meta.url));
const stackVersion = (
  JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
    version: string;
  }
).version;

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A copy of a fixture app, plus `extra` files, as a git repository with every file tracked (or no repository at all). */
function appFrom(
  fixture: string,
  opts: { extra?: Record<string, string>; git?: boolean; untracked?: Record<string, string> } = {},
): string {
  const root = mkdtempSync(join(tmpdir(), "migrate-suite-"));
  dirs.push(root);
  cpSync(join(fixtures, fixture), root, { recursive: true });
  const put = (files: Record<string, string>) => {
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), text);
    }
  };
  put(opts.extra ?? {});
  if (opts.git ?? true) {
    execFileSync("git", ["init", "-q"], { cwd: root });
    execFileSync("git", ["add", "-A"], { cwd: root });
  }
  put(opts.untracked ?? {});
  return root;
}

/** The workspace's Biome, the version the template installs. */
const biome = join(repo, "node_modules", ".bin", "biome");

/** Runs Biome in `root`, as `pnpm exec biome` would. */
function runBiome(root: string, args: string[]) {
  const run = spawnSync(biome, args, { cwd: root, encoding: "utf8" });
  return { stdout: `${run.stdout}${run.stderr}`, code: run.status ?? 1 };
}

/** Runs the CLI in `root`: git for real, `pnpm exec biome` for real, any other `pnpm` recorded and answered with `pnpmCode`. */
async function migrate(root: string, args: string[] = [], pnpmCode = 0) {
  const calls: Call[] = [];
  const out: string[] = [];
  const err: string[] = [];
  const deps: CliDeps = {
    env: {},
    cwd: root,
    log: (m) => out.push(m),
    error: (m) => err.push(m),
    exec: async (command, execArgs, options) => {
      calls.push({ command, args: execArgs, options });
      if (command === "git") return exec(command, execArgs, options);
      const at = execArgs.indexOf("biome");
      if (command === "pnpm" && execArgs[at - 1] === "exec") {
        return runBiome(execArgs[1] as string, execArgs.slice(at + 1));
      }
      return { stdout: "", code: command === "pnpm" ? pnpmCode : 1 };
    },
  };
  const code = await runCli(["migrate-suite", ...args], deps);
  const pnpm = calls.filter((c) => c.command === "pnpm").map((c) => c.args);
  return { code, out: out.join("\n"), err: err.join("\n"), pnpm };
}

/** Every file under `root` but `.git` and `node_modules`, path -> text. */
function snapshot(root: string): Record<string, string> {
  const files: Record<string, string> = {};
  for (const entry of readdirSync(root, { recursive: true, encoding: "utf8" })) {
    const path = entry.split(sep).join("/");
    if (/(^|\/)(\.git|node_modules)(\/|$)/.test(path)) continue;
    try {
      files[path] = readFileSync(join(root, entry), "utf8");
    } catch {
      // A directory.
    }
  }
  return files;
}

const read = (root: string, path: string) => readFileSync(join(root, path), "utf8");
const fixtureFile = (fixture: string, path: string) => read(join(fixtures, fixture), path);
/** Every file of a fixture that holds only the files it changes, to lay over another. */
const overlay = (fixture: string) => snapshot(join(fixtures, fixture));

/** The template's `pnpm-workspace.yaml`, as a new app gets it. */
const templateWorkspace = read(
  join(repo, "template"),
  "{% if stack_version != 'workspace:*' %}pnpm-workspace.yaml{% endif %}",
);

/** Installs `root`'s packages as an app's would be: the example app's `node_modules`, with the workspace's `@wwchen/stack`, `@wwchen/stack-auth` and `@wwchen/stack-notify` (their built `dist`). */
function installModules(root: string): void {
  const example = join(repo, "examples", "basic", "node_modules");
  const modules = join(root, "node_modules");
  if (existsSync(join(modules, "@wwchen"))) return;
  mkdirSync(join(modules, "@wwchen"), { recursive: true });
  for (const name of readdirSync(example)) {
    if (name !== "@wwchen") symlinkSync(realpathSync(join(example, name)), join(modules, name));
  }
  for (const [name, dir] of [
    ["stack", "stack"],
    ["stack-auth", "auth"],
    ["stack-notify", "notify"],
  ]) {
    symlinkSync(join(repo, "packages", dir as string), join(modules, "@wwchen", name as string));
  }
}

/** Type-checks `root` with its own tsconfig, its packages installed by `installModules`. */
function typecheck(root: string): string[] {
  installModules(root);
  const config = ts.getParsedCommandLineOfConfigFile(join(root, "tsconfig.json"), undefined, {
    ...ts.sys,
    onUnRecoverableConfigFileDiagnostic: (d) => {
      throw new Error(ts.flattenDiagnosticMessageText(d.messageText, "\n"));
    },
  });
  if (!config) throw new Error("no tsconfig");
  const program = ts.createProgram(config.fileNames, { ...config.options, incremental: false });
  expect(program.getRootFileNames().map((f) => relative(root, f))).toContain("src/db/schema.ts");
  return ts.getPreEmitDiagnostics(program).map((d) => {
    const where = d.file
      ? `${relative(root, d.file.fileName)}:${d.file.getLineAndCharacterOfPosition(d.start ?? 0).line + 1}: `
      : "";
    return where + ts.flattenDiagnosticMessageText(d.messageText, "\n");
  });
}

/** The template's files that import an old path, and the one line each import becomes. */
const templateImports: [path: string, from: string, to: string][] = [
  ["src/proxy.ts", '"@wwchen/stack/auth/proxy"', '"@wwchen/stack-auth/proxy"'],
  ["src/app/(auth)/actions.ts", '"@wwchen/stack/auth"', '"@wwchen/stack-auth"'],
  ["src/app/(auth)/sign-in/page.tsx", '"@wwchen/stack/auth"', '"@wwchen/stack-auth"'],
  ["tests/unit/proxy.test.ts", '"@wwchen/stack/auth/proxy"', '"@wwchen/stack-auth/proxy"'],
];

describe("stack migrate-suite: an app with the template's shape", () => {
  it("adds the packages, moves every import and adds rateLimit to the schema and auth", async () => {
    const root = appFrom("template-shaped");
    const before = snapshot(root);
    const { code, out, err, pnpm } = await migrate(root);
    expect(err).toBe("");
    expect(code).toBe(0);

    const pkg = JSON.parse(read(root, "package.json"));
    const original = JSON.parse(before["package.json"] as string);
    expect(pkg.dependencies["@wwchen/stack-auth"]).toBe(stackVersion);
    expect(pkg.dependencies["@wwchen/stack-notify"]).toBe(stackVersion);
    // Sorted in among the dependencies; every other key keeps its place.
    expect(Object.keys(pkg.dependencies)).toEqual(
      [...Object.keys(original.dependencies), "@wwchen/stack-auth", "@wwchen/stack-notify"].sort(),
    );
    expect(Object.keys(pkg)).toEqual(Object.keys(original));
    expect(read(root, "package.json")).toBe(`${JSON.stringify(pkg, null, 2)}\n`);
    expect(pnpm).toEqual([["--dir", root, "install", "--no-frozen-lockfile"]]);

    // The schema, auth and mail files read exactly as an app already on the packages.
    for (const path of ["src/db/schema.ts", "src/lib/auth.ts", "src/lib/mail.ts"]) {
      expect(read(root, path), path).toBe(fixtureFile("already-migrated", path));
    }
    for (const [path, from, to] of templateImports) {
      expect(read(root, path), path).toBe((before[path] as string).replace(from, to));
    }
    for (const path of ["src/lib/db.ts", "src/lib/env.ts", "tsconfig.json"]) {
      expect(read(root, path), path).toBe(before[path]);
    }

    expect(out).toContain(
      `package.json: added @wwchen/stack-auth ${stackVersion}, @wwchen/stack-notify ${stackVersion}`,
    );
    expect(out).toContain("imports moved to the suite's packages in 7 files");
    expect(out).toContain("src/db/schema.ts: exports rateLimit");
    expect(out).toContain("src/lib/auth.ts: passes rateLimit to betterAuthProvider");
    expect(out).not.toContain("by hand");
  });

  it("typechecks once migrated", async () => {
    const root = appFrom("template-shaped");
    expect((await migrate(root)).code).toBe(0);
    expect(typecheck(root)).toEqual([]);
  });

  it("changes nothing on a second run, and installs nothing", async () => {
    const root = appFrom("template-shaped");
    await migrate(root);
    const once = snapshot(root);
    const second = await migrate(root);
    expect(second.code).toBe(0);
    expect(snapshot(root)).toEqual(once);
    expect(second.pnpm).toEqual([]);
    expect(second.out).toBe("migrate-suite: nothing to change");
  });

  it("walks the tree outside git, skipping node_modules", async () => {
    const dependency = 'export { safeNext } from "@wwchen/stack/auth";\n';
    const root = appFrom("template-shaped", {
      git: false,
      extra: { "node_modules/some-dependency/index.ts": dependency },
    });
    expect((await migrate(root)).code).toBe(0);
    expect(read(root, "src/proxy.ts")).toContain('"@wwchen/stack-auth/proxy"');
    expect(read(root, "node_modules/some-dependency/index.ts")).toBe(dependency);
  });

  it("rewrites only files git tracks", async () => {
    const scratch = 'export { safeNext } from "@wwchen/stack/auth";\n';
    const root = appFrom("template-shaped", { untracked: { "src/scratch.ts": scratch } });
    expect((await migrate(root)).code).toBe(0);
    expect(read(root, "src/scratch.ts")).toBe(scratch);
  });

  it("sorts the imports it moved with the app's Biome, so the app's lint passes", async () => {
    const sink = [
      'import { countSinkLines, waitForMagicLink } from "@wwchen/stack/mail";',
      'import { Banner } from "@wwchen/stack/ui";',
      "",
      "export const sink = { Banner, countSinkLines, waitForMagicLink };",
      "",
    ].join("\n");
    const root = appFrom("template-shaped", {
      extra: {
        "biome.json": read(join(repo, "examples", "basic"), "biome.json"),
        "src/lib/sink.ts": sink,
      },
    });
    installModules(root);
    const before = snapshot(root);
    const { code, pnpm } = await migrate(root);
    expect(code).toBe(0);

    const rewritten = Object.keys(before).filter((path) => read(root, path) !== before[path]);
    const sources = rewritten.filter((path) => path.endsWith(".ts") || path.endsWith(".tsx"));
    expect(sources).toContain("src/lib/sink.ts");
    expect(pnpm).toEqual([
      [
        "--dir",
        root,
        "exec",
        "biome",
        "check",
        "--write",
        "--formatter-enabled=false",
        "--linter-enabled=false",
        "--no-errors-on-unmatched",
        "--files-ignore-unknown=true",
        ...sources.sort().map((path) => join(root, path)),
      ],
      ["--dir", root, "install", "--no-frozen-lockfile"],
    ]);
    expect(read(root, "src/lib/sink.ts")).toBe(
      [
        'import { Banner } from "@wwchen/stack/ui";',
        'import { waitForMagicLink } from "@wwchen/stack-auth";',
        'import { countSinkLines } from "@wwchen/stack-notify";',
        "",
        "export const sink = { Banner, countSinkLines, waitForMagicLink };",
        "",
      ].join("\n"),
    );
    const ci = runBiome(root, ["ci", "--colors=off", ...rewritten]);
    expect(ci.stdout).not.toMatch(/organizeImports|error/i);
    expect(ci.code).toBe(0);
  });

  it("adds the packages as workspace:* where the app takes the stack from its workspace", async () => {
    const pkg = JSON.parse(fixtureFile("template-shaped", "package.json"));
    pkg.dependencies["@wwchen/stack"] = "workspace:*";
    const root = appFrom("template-shaped", {
      extra: { "package.json": `${JSON.stringify(pkg, null, 2)}\n` },
    });
    const { out } = await migrate(root);
    const migrated = JSON.parse(read(root, "package.json"));
    expect(migrated.dependencies["@wwchen/stack-auth"]).toBe("workspace:*");
    expect(migrated.dependencies["@wwchen/stack-notify"]).toBe("workspace:*");
    expect(out).toContain(
      "package.json: added @wwchen/stack-auth workspace:*, @wwchen/stack-notify workspace:*",
    );
  });

  it("reports pnpm install's failure", async () => {
    const root = appFrom("template-shaped");
    const { code, err } = await migrate(root, [], 7);
    expect(code).toBe(7);
    expect(err).toContain("pnpm install");
  });
});

describe("stack migrate-suite: an app with its own shape", () => {
  it("leaves the schema and auth as they are, moving only their imports, and prints the lines to add", async () => {
    const root = appFrom("custom-shaped");
    const before = snapshot(root);
    const { code, out } = await migrate(root);
    expect(code).toBe(0);

    expect(read(root, "src/db/schema.ts")).toBe(
      (before["src/db/schema.ts"] as string).replace(
        '"@wwchen/stack/auth/better-auth"',
        '"@wwchen/stack-auth/better-auth"',
      ),
    );
    expect(read(root, "src/lib/auth.ts")).toBe(
      (before["src/lib/auth.ts"] as string)
        .replace('"@wwchen/stack/auth"', '"@wwchen/stack-auth"')
        .replace('"@wwchen/stack/auth/better-auth"', '"@wwchen/stack-auth/better-auth"'),
    );
    expect(read(root, "src/db/schema.ts")).not.toContain("rateLimit");
    expect(read(root, "src/lib/auth.ts")).not.toContain("rateLimit");

    expect(out).toContain(
      [
        "src/db/schema.ts does not have the template's shape, so rateLimit is not added to it (only its imports were moved). Export the rate_limit table by hand, so this line reads:",
        '  export const { appUser: user, session, account, verification, rateLimit } = authTables({ userTable: "user" });',
      ].join("\n"),
    );
    expect(out).toContain(
      [
        "src/lib/auth.ts does not have the template's shape, so rateLimit is not added to it (only its imports were moved). Pass the rate_limit table to betterAuthProvider by hand, so these lines read:",
        '  import { account, rateLimit, session, user, verification } from "../db/schema.ts";',
        "  tables: { appUser: user, session, account, verification, rateLimit },",
      ].join("\n"),
    );
  });

  it("moves type-only, re-exported and dynamic imports, and splits waitForMagicLink out of mail", async () => {
    const root = appFrom("custom-shaped");
    await migrate(root);
    expect(read(root, "tests/e2e/sign-in.ts")).toBe(
      fixtureFile("custom-shaped", "tests/e2e/sign-in.ts")
        .replace(
          'import type { Session } from "@wwchen/stack/auth";',
          'import type { Session } from "@wwchen/stack-auth";',
        )
        .replace(
          'import { countSinkLines, waitForMagicLink } from "@wwchen/stack/mail";',
          'import { waitForMagicLink } from "@wwchen/stack-auth";\nimport { countSinkLines } from "@wwchen/stack-notify";',
        )
        .replace(
          'export { safeNext } from "@wwchen/stack/auth";',
          'export { safeNext } from "@wwchen/stack-auth";',
        )
        .replace('import("@wwchen/stack/auth/proxy")', 'import("@wwchen/stack-auth/proxy")'),
    );
  });

  it("never rewrites a comment or a string that names an old path, and points out a string that is exactly one", async () => {
    const root = appFrom("custom-shaped");
    const { out } = await migrate(root);
    const migrated = read(root, "tests/e2e/sign-in.ts");
    expect(migrated).toContain(
      "// Sign-in once came from @wwchen/stack/auth; this comment keeps naming it.",
    );
    expect(migrated).toContain('"Moved out of @wwchen/stack/auth into its own package."');
    expect(migrated).toContain('export const mocked = "@wwchen/stack/mail";');
    expect(out).toContain(
      'tests/e2e/sign-in.ts:12: a string names "@wwchen/stack/mail" outside an import; if it names the module, change it to "@wwchen/stack-notify"',
    );
    // Line 12 once the mail import is split in two; the sentence that only mentions a path is not pointed out.
    expect(out.match(/a string names/g)).toHaveLength(1);
  });

  it("typechecks once migrated", async () => {
    const root = appFrom("custom-shaped");
    expect((await migrate(root)).code).toBe(0);
    expect(typecheck(root)).toEqual([]);
  });

  it("changes nothing on a second run", async () => {
    const root = appFrom("custom-shaped");
    const first = await migrate(root);
    const once = snapshot(root);
    const second = await migrate(root);
    expect(snapshot(root)).toEqual(once);
    expect(second.pnpm).toEqual([]);
    // Nothing moved this time, so the note says only what was held back.
    expect(second.out).toContain(
      "src/db/schema.ts does not have the template's shape, so rateLimit is not added to it. Export",
    );
    expect(second.out).not.toContain("imports moved");
    expect(first.out).toContain("imports moved");
  });

  it("leaves auth alone while the schema does not export rateLimit", async () => {
    const root = appFrom("template-shaped", {
      extra: {
        "src/db/schema.ts": [
          'import { authTables } from "@wwchen/stack/auth/better-auth";',
          "",
          "const tables = authTables();",
          "export const { appUser, session, account, verification } = tables;",
          "",
        ].join("\n"),
      },
    });
    const { code, out } = await migrate(root);
    expect(code).toBe(0);
    expect(read(root, "src/db/schema.ts")).not.toContain("rateLimit");
    expect(read(root, "src/lib/auth.ts")).not.toContain("rateLimit,");
    expect(read(root, "src/lib/auth.ts")).toContain('from "@wwchen/stack-auth/better-auth"');
    expect(out).toContain(
      [
        "src/db/schema.ts does not have the template's shape, so rateLimit is not added to it (only its imports were moved). Export the rate_limit table by hand, adding this line:",
        "  export const { rateLimit } = authTables();",
      ].join("\n"),
    );
    expect(out).toContain(
      "src/lib/auth.ts gets no rateLimit until src/db/schema.ts exports it (only its imports were moved). Then make these lines read:",
    );
    expect(out).toContain(
      '  import { account, appUser, rateLimit, session, verification } from "../db/schema.ts";',
    );
  });
});

describe("stack migrate-suite: a provider given rate_limit the schema does not export", () => {
  const SCHEMA = "src/db/schema.ts";
  const AUTH = "src/lib/auth.ts";
  const install = (root: string) => ["--dir", root, "install", "--no-frozen-lockfile"];
  const movedImports = (text: string) =>
    text
      .replace('"@wwchen/stack/auth"', '"@wwchen/stack-auth"')
      .replace('"@wwchen/stack/auth/better-auth"', '"@wwchen/stack-auth/better-auth"');

  /** Runs the migration that refuses, checks it finished everything else, then makes the schema as printed and runs again. */
  async function refusesUntilExported(
    root: string,
    printed: string[],
    exportTable: (schema: string) => string,
  ) {
    const before = snapshot(root);
    const { code, out, err, pnpm } = await migrate(root);
    expect(code).toBe(1);
    expect(out).toContain(printed.join("\n"));
    expect(err).toContain(
      "src/lib/auth.ts gives betterAuthProvider the rate_limit table from authTables(), and src/db/schema.ts does not export it: every sign-in would answer `unavailable` until the table is exported and migrated.",
    );
    expect(err).toContain("run this command again, then `pnpm exec stack db:upgrade`");
    // Copier runs its tasks before it puts back the app's own changes, so the tree this leaves must never be committed.
    expect(err).toContain("commit nothing from this run");
    expect(err).toContain("run `copier update` again with `--skip-tasks`");
    // Nothing half-done: rateLimit is added nowhere, every other change is complete and installed.
    expect(read(root, SCHEMA)).toBe(movedImports(before[SCHEMA] as string));
    expect(read(root, AUTH)).toBe(movedImports(before[AUTH] as string));
    expect(JSON.parse(read(root, "package.json")).dependencies["@wwchen/stack-auth"]).toBe(
      stackVersion,
    );
    expect(pnpm).toEqual([install(root)]);

    // Run again as it was: the same refusal, and nothing written or installed.
    const refused = snapshot(root);
    const again = await migrate(root);
    expect(again.code).toBe(1);
    expect(again.err).toContain("`unavailable`");
    expect(snapshot(root)).toEqual(refused);
    expect(again.pnpm).toEqual([]);

    // Once the schema exports the table, a run exits 0 and changes nothing.
    writeFileSync(join(root, SCHEMA), exportTable(read(root, SCHEMA)));
    const exported = snapshot(root);
    const fixed = await migrate(root);
    expect(fixed.err).toBe("");
    expect(fixed.code).toBe(0);
    expect(fixed.out).toBe("migrate-suite: nothing to change");
    expect(snapshot(root)).toEqual(exported);
    expect(fixed.pnpm).toEqual([]);
  }

  it("refuses when auth passes authTables() whole, until the schema exports rateLimit", async () => {
    const line = "export const { rateLimit } = authTables();";
    await refusesUntilExported(
      appFrom("template-shaped", { extra: overlay("whole-tables") }),
      [
        "src/db/schema.ts does not have the template's shape, so rateLimit is not added to it (only its imports were moved). Export the rate_limit table by hand, adding this line:",
        `  ${line}`,
      ],
      (schema) => `${schema}${line}\n`,
    );
  });

  const spreads: [name: string, auth: (text: string) => string][] = [
    ["a spread of a const bound to authTables()", (text) => text],
    [
      "a spread of an authTables() call",
      (text) =>
        text
          .replace('const tables = authTables({ userTable: "user" });\n\n', "")
          .replace("tables: { ...tables },", 'tables: { ...authTables({ userTable: "user" }) },'),
    ],
    [
      "a const bound to authTables(), passed whole",
      (text) => text.replace("tables: { ...tables },", "tables,"),
    ],
  ];
  it.each(spreads)("refuses on %s, until the schema exports rateLimit", async (_name, auth) => {
    const files = overlay("spread-tables");
    const authText = auth(files[AUTH] as string);
    expect(authText).toContain("authTables(");
    const original =
      'export const { appUser: user, session, account, verification } = authTables({ userTable: "user" });';
    const line =
      'export const { appUser: user, session, account, verification, rateLimit } = authTables({ userTable: "user" });';
    await refusesUntilExported(
      appFrom("template-shaped", { extra: { ...files, [AUTH]: authText } }),
      [
        "src/db/schema.ts does not have the template's shape, so rateLimit is not added to it (only its imports were moved). Export the rate_limit table by hand, so this line reads:",
        `  ${line}`,
      ],
      (schema) => schema.replace(original, line),
    );
  });

  it("exports rateLimit from a schema with the template's shape, leaving auth's authTables() as it is", async () => {
    const auth = overlay("whole-tables")[AUTH] as string;
    const root = appFrom("template-shaped", { extra: { [AUTH]: auth } });
    const { code, out, err } = await migrate(root);
    expect(err).toBe("");
    expect(code).toBe(0);
    expect(read(root, SCHEMA)).toBe(fixtureFile("already-migrated", SCHEMA));
    expect(read(root, AUTH)).toBe(movedImports(auth));
    expect(out).toContain("src/db/schema.ts: exports rateLimit");
    expect(out).not.toContain("by hand");
  });

  it("passes when the schema already exports rateLimit", async () => {
    const root = appFrom("already-migrated", {
      extra: { [AUTH]: movedImports(overlay("whole-tables")[AUTH] as string) },
    });
    const { code, out, err } = await migrate(root);
    expect(err).toBe("");
    expect(code).toBe(0);
    expect(out).toBe("migrate-suite: nothing to change");
  });
});

describe("stack migrate-suite: pnpm's release-age hold", () => {
  const WS = "pnpm-workspace.yaml";
  const install = (root: string) => ["--dir", root, "install", "--no-frozen-lockfile"];
  /** The file an app made before the suite had more than one package. */
  const beforeSuite = templateWorkspace.replace(
    '  - "@wwchen/stack-auth"\n  - "@wwchen/stack-notify"\n',
    "",
  );
  const added =
    "migrate-suite: pnpm-workspace.yaml: minimumReleaseAgeExclude now lists @wwchen/stack-auth, @wwchen/stack-notify";

  it("adds the packages it adds to package.json to the list, beside @wwchen/stack", async () => {
    expect(beforeSuite).not.toBe(templateWorkspace);
    const root = appFrom("template-shaped", { extra: { [WS]: beforeSuite } });
    const { code, out, pnpm } = await migrate(root);
    expect(code).toBe(0);
    expect(read(root, WS)).toBe(templateWorkspace);
    expect(out).toContain(added);
    expect(pnpm).toEqual([install(root)]);
  });

  it("adds the packages an app already depends on, and installs though package.json is unchanged", async () => {
    const root = appFrom("already-migrated", { extra: { [WS]: beforeSuite } });
    const pkg = read(root, "package.json");
    const { code, out, pnpm } = await migrate(root);
    expect(code).toBe(0);
    expect(read(root, WS)).toBe(templateWorkspace);
    expect(read(root, "package.json")).toBe(pkg);
    expect(out).toBe(added);
    expect(pnpm).toEqual([install(root)]);
  });

  it("keeps the file's own style: indent, quotes, comments and the items' order", async () => {
    const before = [
      "packages:",
      "  - .",
      "minimumReleaseAgeExclude:",
      "- '@lew-ds/*'",
      "# The stack, by name.",
      "- '@wwchen/stack' # pinned exactly",
      "",
      "allowBuilds:",
      "  esbuild: true",
      "",
    ].join("\n");
    const root = appFrom("already-migrated", { extra: { [WS]: before } });
    expect((await migrate(root)).code).toBe(0);
    expect(read(root, WS)).toBe(
      before.replace(
        "- '@wwchen/stack' # pinned exactly\n",
        "- '@wwchen/stack' # pinned exactly\n- '@wwchen/stack-auth'\n- '@wwchen/stack-notify'\n",
      ),
    );
  });

  it("appends to a flow list", async () => {
    const root = appFrom("already-migrated", {
      extra: { [WS]: 'minimumReleaseAgeExclude: ["@lew-ds/*", "@wwchen/stack"]\n' },
    });
    expect((await migrate(root)).code).toBe(0);
    expect(read(root, WS)).toBe(
      'minimumReleaseAgeExclude: ["@lew-ds/*", "@wwchen/stack", "@wwchen/stack-auth", "@wwchen/stack-notify"]\n',
    );
  });

  it("adds the key, with every suite package, where minimumReleaseAge is set and nothing is exempt", async () => {
    const before = "minimumReleaseAge: 1440\nallowBuilds:\n  esbuild: true\n";
    const root = appFrom("template-shaped", { extra: { [WS]: before } });
    const { code, out } = await migrate(root);
    expect(code).toBe(0);
    expect(read(root, WS)).toBe(
      [
        "minimumReleaseAge: 1440",
        "minimumReleaseAgeExclude:",
        '  - "@wwchen/stack"',
        '  - "@wwchen/stack-auth"',
        '  - "@wwchen/stack-notify"',
        "allowBuilds:",
        "  esbuild: true",
        "",
      ].join("\n"),
    );
    expect(out).toContain(
      "pnpm-workspace.yaml: minimumReleaseAgeExclude now lists @wwchen/stack, @wwchen/stack-auth, @wwchen/stack-notify",
    );
  });

  it("changes nothing where every package is already exempt, by name or by pattern", async () => {
    for (const text of [templateWorkspace, 'minimumReleaseAgeExclude:\n  - "@wwchen/*"\n']) {
      const root = appFrom("already-migrated", { extra: { [WS]: text } });
      const { code, out, pnpm } = await migrate(root);
      expect(code).toBe(0);
      expect(out).toBe("migrate-suite: nothing to change");
      expect(read(root, WS)).toBe(text);
      expect(pnpm).toEqual([]);
    }
  });

  it("changes nothing where neither key is set, where the hold is off, or where there is no file", async () => {
    for (const text of ["allowBuilds:\n  esbuild: true\n", "minimumReleaseAge: 0\n"]) {
      const root = appFrom("already-migrated", { extra: { [WS]: text } });
      expect((await migrate(root)).out).toBe("migrate-suite: nothing to change");
      expect(read(root, WS)).toBe(text);
    }
    const root = appFrom("already-migrated");
    expect((await migrate(root)).out).toBe("migrate-suite: nothing to change");
    expect(existsSync(join(root, WS))).toBe(false);
  });

  it("says what to add where the key is not a list it can read", async () => {
    const text = 'minimumReleaseAgeExclude: "@wwchen/stack"\n';
    const root = appFrom("already-migrated", { extra: { [WS]: text } });
    const { code, out, pnpm } = await migrate(root);
    expect(code).toBe(0);
    expect(read(root, WS)).toBe(text);
    expect(pnpm).toEqual([]);
    expect(out).toBe(
      [
        "migrate-suite: pnpm-workspace.yaml's minimumReleaseAgeExclude is not a list migrate-suite can read; add these to it by hand, or a release of them is held for a day:",
        '  - "@wwchen/stack"',
        '  - "@wwchen/stack-auth"',
        '  - "@wwchen/stack-notify"',
      ].join("\n"),
    );
  });
});

describe("stack migrate-suite: imports from @wwchen/stack/mail", () => {
  const mailFile = (text: string) => appFrom("already-migrated", { extra: { "src/x.ts": text } });

  it("moves an import of waitForMagicLink alone to @wwchen/stack-auth", async () => {
    const root = mailFile('import { waitForMagicLink as wait } from "@wwchen/stack/mail";\n');
    await migrate(root);
    expect(read(root, "src/x.ts")).toBe(
      'import { waitForMagicLink as wait } from "@wwchen/stack-auth";\n',
    );
  });

  it("splits a type-only re-export, keeping its quotes", async () => {
    const root = mailFile("export type { Mailer, waitForMagicLink } from '@wwchen/stack/mail';\n");
    await migrate(root);
    expect(read(root, "src/x.ts")).toBe(
      "export type { waitForMagicLink } from '@wwchen/stack-auth';\nexport type { Mailer } from '@wwchen/stack-notify';\n",
    );
  });

  it("re-exports everything mail did from the two packages", async () => {
    const root = mailFile('export * from "@wwchen/stack/mail";\n');
    await migrate(root);
    expect(read(root, "src/x.ts")).toBe(
      'export { waitForMagicLink } from "@wwchen/stack-auth";\nexport * from "@wwchen/stack-notify";\n',
    );
  });

  it("leaves a whole-module import that uses waitForMagicLink, and says what to change", async () => {
    const text =
      'import * as mail from "@wwchen/stack/mail";\n\nexport const wait = mail.waitForMagicLink;\n';
    const root = mailFile(text);
    const { out } = await migrate(root);
    expect(read(root, "src/x.ts")).toBe(text);
    expect(out).toContain(
      'src/x.ts:1: "@wwchen/stack/mail" is imported whole and the file uses waitForMagicLink; left as is. Import waitForMagicLink from "@wwchen/stack-auth" and the rest from "@wwchen/stack-notify".',
    );
  });

  it("moves a whole-module import that does not use waitForMagicLink", async () => {
    const root = mailFile(
      'const mail = await import("@wwchen/stack/mail");\nexport const m = mail;\n',
    );
    await migrate(root);
    expect(read(root, "src/x.ts")).toContain('import("@wwchen/stack-notify")');
  });
});

describe("stack migrate-suite: module mocks in tests", () => {
  const testFile = (text: string) =>
    appFrom("already-migrated", { extra: { "tests/unit/x.test.ts": text } });

  it("moves the module a vi.mock, vi.doMock or vi.importActual names, and flags every other string", async () => {
    const text = [
      'import { vi } from "vitest";',
      "",
      'vi.mock("@wwchen/stack/auth");',
      'vi.mock("@wwchen/stack/mail", () => ({ countSinkLines: () => 0 }));',
      'vi.doMock("@wwchen/stack/auth/proxy");',
      'vi.unmock("@wwchen/stack/auth/better-auth");',
      'export const actual = await vi.importActual("@wwchen/stack/auth");',
      'export const label = "@wwchen/stack/auth";',
      "",
    ].join("\n");
    const root = testFile(text);
    const { out } = await migrate(root);
    expect(read(root, "tests/unit/x.test.ts")).toBe(
      text
        .replace('vi.mock("@wwchen/stack/auth")', 'vi.mock("@wwchen/stack-auth")')
        .replace('vi.mock("@wwchen/stack/mail"', 'vi.mock("@wwchen/stack-notify"')
        .replace('vi.doMock("@wwchen/stack/auth/proxy")', 'vi.doMock("@wwchen/stack-auth/proxy")')
        .replace(
          'vi.unmock("@wwchen/stack/auth/better-auth")',
          'vi.unmock("@wwchen/stack-auth/better-auth")',
        )
        .replace('vi.importActual("@wwchen/stack/auth")', 'vi.importActual("@wwchen/stack-auth")'),
    );
    expect(out).toContain(
      'tests/unit/x.test.ts:8: a string names "@wwchen/stack/auth" outside an import',
    );
    expect(out.match(/a string names/g)).toHaveLength(1);
  });

  it("leaves a vi.mock of mail in a file that uses waitForMagicLink, and says what to change", async () => {
    const text = [
      'import { vi } from "vitest";',
      "",
      'vi.mock("@wwchen/stack/mail", () => ({ waitForMagicLink: vi.fn() }));',
      "",
    ].join("\n");
    const root = testFile(text);
    const { out } = await migrate(root);
    expect(read(root, "tests/unit/x.test.ts")).toBe(text);
    expect(out).toContain(
      'tests/unit/x.test.ts:3: "@wwchen/stack/mail" is imported whole and the file uses waitForMagicLink; left as is.',
    );
  });
});

describe("stack migrate-suite: strings that are not paths", () => {
  it("says nothing about a string that names a property every object has", async () => {
    const root = appFrom("already-migrated", {
      extra: {
        "src/names.ts":
          'export const names = ["constructor", "toString", "valueOf", "hasOwnProperty", "__proto__"];\n',
      },
    });
    expect((await migrate(root)).out).toBe("migrate-suite: nothing to change");
    expect((await migrate(root)).out).toBe("migrate-suite: nothing to change");
  });
});

describe("stack migrate-suite: an app already on the packages", () => {
  it("changes nothing and installs nothing", async () => {
    const root = appFrom("already-migrated");
    const before = snapshot(root);
    const { code, out, pnpm } = await migrate(root);
    expect(code).toBe(0);
    expect(snapshot(root)).toEqual(before);
    expect(pnpm).toEqual([]);
    expect(out).toBe("migrate-suite: nothing to change");
  });
});

describe("stack migrate-suite: a new app", () => {
  // The template is what migrate-suite makes of an app with its shape, so Copier's task changes nothing on a new app.
  it("changes nothing in the example the template renders, and installs nothing", async () => {
    const root = mkdtempSync(join(tmpdir(), "migrate-suite-"));
    dirs.push(root);
    const example = join(repo, "examples", "basic");
    cpSync(example, root, {
      recursive: true,
      filter: (path) => !/(^|\/)(node_modules|\.next)$/.test(relative(example, path)),
    });
    execFileSync("git", ["init", "-q"], { cwd: root });
    execFileSync("git", ["add", "-A"], { cwd: root });
    const before = snapshot(root);
    const { code, out, pnpm } = await migrate(root, ["--expect", "workspace:*"]);
    expect(code).toBe(0);
    expect(out).toBe("migrate-suite: nothing to change");
    expect(pnpm).toEqual([]);
    expect(snapshot(root)).toEqual(before);
  });
});

describe("stack migrate-suite --expect", () => {
  it("refuses before changing anything when the installed stack is another version", async () => {
    const root = appFrom("template-shaped");
    const before = snapshot(root);
    const { code, err, pnpm } = await migrate(root, ["--expect", "9.9.9"]);
    expect(code).toBe(1);
    expect(err).toBe(`Upgrade @wwchen/stack to 9.9.9 first: ${stackVersion} is installed.`);
    expect(snapshot(root)).toEqual(before);
    expect(pnpm).toEqual([]);
  });

  it("runs when the installed stack is the version expected, or the example's workspace:*", async () => {
    for (const expected of [stackVersion, "workspace:*"]) {
      const root = appFrom("template-shaped");
      expect((await migrate(root, ["--expect", expected])).code, expected).toBe(0);
      expect(read(root, "src/lib/mail.ts")).toContain('"@wwchen/stack-notify"');
    }
  });

  it("refuses an argument it does not know", async () => {
    const root = appFrom("already-migrated");
    expect((await migrate(root, ["--expect"])).code).toBe(1);
    expect((await migrate(root, ["--force"])).code).toBe(1);
  });
});
