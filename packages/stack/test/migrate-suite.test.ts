import { execFileSync } from "node:child_process";
import {
  cpSync,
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

/** Runs the CLI in `root`: git for real, `pnpm` recorded and answered with `pnpmCode`. */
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

/**
 * Type-checks `root` with its own tsconfig, resolving packages as an installed app would: the example app's `node_modules`, with the workspace's `@wwchen/stack`, `@wwchen/stack-auth` and `@wwchen/stack-notify` (their built `dist`).
 */
function typecheck(root: string): string[] {
  const example = join(repo, "examples", "basic", "node_modules");
  const modules = join(root, "node_modules");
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
        "src/db/schema.ts does not have the template's shape, so it is left as is. Export the rate_limit table by hand, so this line reads:",
        '  export const { appUser: user, session, account, verification, rateLimit } = authTables({ userTable: "user" });',
      ].join("\n"),
    );
    expect(out).toContain(
      [
        "src/lib/auth.ts does not have the template's shape, so it is left as is. Pass the rate_limit table to betterAuthProvider by hand, so these lines read:",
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
      'tests/e2e/sign-in.ts:12: a string names "@wwchen/stack/mail" outside an import; if it names the module (a test\'s module mock), change it to "@wwchen/stack-notify"',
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
    expect(second.out).toContain("src/db/schema.ts does not have the template's shape");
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
        "src/db/schema.ts does not have the template's shape, so it is left as is. Export the rate_limit table by hand, adding this line:",
        "  export const { rateLimit } = authTables();",
      ].join("\n"),
    );
    expect(out).toContain(
      "src/lib/auth.ts is left as is until src/db/schema.ts exports rateLimit. Then make these lines read:",
    );
    expect(out).toContain(
      '  import { account, appUser, rateLimit, session, verification } from "../db/schema.ts";',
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
