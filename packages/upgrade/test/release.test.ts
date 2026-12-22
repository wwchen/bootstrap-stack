import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { OWN_VERSION } from "../src/context.ts";
import { annotation, editFile, TODO_HEADING, todoSummary } from "../src/index.ts";
import { FRAGMENTS } from "../src/release-0-10/env.ts";
import {
  BLOCK_FILE_COMMENTS,
  blockFileCommentEdit,
  type FileEdit,
} from "../src/release-0-10/index.ts";
import { DB_TOOLING_VARS } from "../src/release-0-11/env.ts";
import {
  appFrom,
  changed,
  example,
  exampleCopy,
  expectedText,
  filesIn,
  installModules,
  read,
  repo,
  snapshot,
  stackVersion,
  tempDir,
  typecheck,
  upgrade,
} from "./helpers/app.ts";

const fixtures = fileURLToPath(new URL("./fixtures/release-0-10/", import.meta.url));
/** A fixture app with the example's Biome config, so the files the upgrade writes are formatted as an app's are. */
const app = (fixture: string, opts: Parameters<typeof appFrom>[1] = {}) =>
  appFrom(join(fixtures, fixture), {
    ...opts,
    extra: { "biome.json": read(example, "biome.json"), ...opts.extra },
  });

/** A block file's own text: every marked block taken out, and runs of blank lines made one. */
const outsideBlocks = (text: string) =>
  text
    .replace(/^(?:<!-- |# )BEGIN:(\S+)(?: -->)?\n[\s\S]*?^(?:<!-- |# )END:\1(?: -->)?\n/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

/** The template's greeting component and its stories. */
const GREETING = ["src/components/welcome.tsx", "src/components/welcome.stories.tsx"];

/** A file's import declarations, one per line. */
const imports = (text: string) =>
  [...text.matchAll(/^import [\s\S]*?;$/gm)].map(([decl]) => decl.replace(/\s+/g, " ")).join("\n");

/** The files where the app places sign-in's assume components by hand (`docs/upgrading.md`): the banner and picker in its layout, the mail-free form on its sign-in page. */
const ASSUME_BY_HAND = ["src/app/(app)/layout.tsx", "src/app/(auth)/sign-in/page.tsx"];

/** A file's code without its comment lines. */
const code = (text: string) =>
  text
    .split("\n")
    .filter((line) => !/^\s*(\/\/|\/\*|\*|#)/.test(line))
    .join("\n");

/** The schema's code without connected accounts' table, which the example renders and the fixture's app does not have. */
const schemaCode = (text: string) =>
  code(text)
    .split("\n")
    .filter((line) => !/@wwchen\/stack-connections|connectionTable\(/.test(line))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

/** A component the app places by hand. */
const PLACED =
  /<(AssumeBanner|AssumePicker|SignInWithoutMail)\b|^import \{ (AssumeBanner|AssumePicker|SignInWithoutMail) \}/;

/**
 * A file's code without what placing the assume components adds: the lines that import or render them, the `<div>` that holds the picker beside sign-out (its contents a level out), and the sign-in page's notice for a refused mail-free sign-in.
 */
function codeButAssume(text: string): string {
  const lines = code(text).split("\n");
  const kept: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] as string;
    if (PLACED.test(line.trim())) continue;
    if (line.trim() === 'if (failed === "refused") {') {
      const indent = line.slice(0, line.length - line.trimStart().length);
      while (i < lines.length && lines[i] !== `${indent}}`) i++;
      continue;
    }
    if (line.trim().startsWith("<div") && lines[i + 1]?.trim() === "<AssumePicker />") {
      const indent = line.slice(0, line.length - line.trimStart().length);
      for (i += 2; i < lines.length && lines[i] !== `${indent}</div>`; i++)
        kept.push((lines[i] as string).slice(2));
      continue;
    }
    kept.push(line);
  }
  return kept.join("\n");
}

/**
 * The example's text as the template renders it with sign-up closed, the answer an existing app's update gets: the example opens sign-up, which the fixture's app does not. Takes out the table that counts sign-in links, the `signUp` option, and the sign-in page's reading of `auth.signUp` with the sentences only an open page shows; the template's test imports `existsSync` for the test a closed app has.
 */
function signUpClosed(text: string): string {
  const lines = text
    .replace(/, signUpLimit\b|\bsignUpLimit, /g, "")
    .replace(
      /^function noticeFor\(\n\s+(params: .*),\n\s+open: boolean,\n\): /m,
      "function noticeFor($1): ",
    )
    .replace("noticeFor(params, open)", "noticeFor(params)")
    .replace(
      'import { mkdtempSync, readFileSync, rmSync } from "node:fs";',
      'import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";',
    )
    .split("\n");
  const kept: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] as string;
    const trimmed = line.trim();
    const indent = line.slice(0, line.length - line.trimStart().length);
    if (
      /^(signUp: \{ open: true \},|const \{ open \} = auth\.signUp;|const paused = |\{open \? )/.test(
        trimmed,
      )
    )
      continue;
    if (/^if \(.*\bopen\b.*\) \{$/.test(trimmed)) {
      while (i < lines.length && lines[i] !== `${indent}}`) i++;
      continue;
    }
    if (trimmed === "{paused ? (") {
      while (i < lines.length && lines[i] !== `${indent}) : null}`) i++;
      continue;
    }
    kept.push(line);
  }
  return kept.join("\n");
}

describe("this release's edits", () => {
  for (const fixture of ["template-shaped", "custom-shaped"]) {
    it(`brings a 0.9-shaped app to this release's shape: ${fixture}`, async () => {
      const root = app(fixture);
      installModules(root);
      const before = snapshot(root);
      const { code: exit, err, pnpm } = await upgrade(root);
      expect(err).toBe("");
      expect(exit).toBe(0);
      const expected = join(fixtures, "expected", fixture);
      const edited = changed(before, snapshot(root));
      expect(edited).toEqual(filesIn(expected));
      for (const path of edited) expect(read(root, path), path).toBe(expectedText(expected, path));
      expect(pnpm.at(-1)).toEqual(["--dir", root, "install", "--no-frozen-lockfile"]);
    });
  }

  it("leaves the template-shaped app as the template renders it, but for comments", () => {
    const expected = join(fixtures, "expected", "template-shaped");
    expect(read(expected, "stack.config.ts")).toBe(read(join(repo, "template"), "stack.config.ts"));
    for (const path of filesIn(expected).filter((path) => /\.tsx?$/.test(path))) {
      // The upgrade moves a test's imports; what a template test checks arrives with `copier update`. The greeting and its story are the app's own once written (Copier skips them on update), so the upgrade owns only their imports; the fixture's greeting is 0.9's, which takes `email` and `admin`. Where the app places the assume components by hand, the upgrade owns the file but for them.
      const own = ASSUME_BY_HAND.includes(path)
        ? codeButAssume
        : path === "src/db/schema.ts"
          ? schemaCode
          : path.startsWith("tests/") || GREETING.includes(path)
            ? imports
            : code;
      expect(own(read(expected, path)), path).toBe(own(signUpClosed(read(example, path))));
    }
    for (const { file } of BLOCK_FILE_COMMENTS) {
      expect(outsideBlocks(read(expected, file)), file).toBe(outsideBlocks(read(example, file)));
    }
  });

  it("leaves an app that typechecks", async () => {
    const root = app("template-shaped");
    expect((await upgrade(root)).code).toBe(0);
    expect(typecheck(root)).toEqual([]);
  });

  it("says what it did, and adds @wwchen/stack-connections where a file imports connections", async () => {
    const template = await upgrade(app("template-shaped"));
    expect(template.out).toBe(
      [
        `stack-upgrade: package.json: added @wwchen/stack-db ${stackVersion}, @wwchen/stack-fe ${stackVersion}, @wwchen/stack-infra ${stackVersion}`,
        "stack-upgrade: stack.files.json: recorded, for `stack sync` to write, 5 files:",
        "  next.config.ts",
        "  src/app/(auth)/actions.ts",
        "  src/app/api/auth/[...all]/route.ts",
        "  src/app/api/health/route.ts",
        "  src/proxy.ts",
        "stack-upgrade: imports moved to the suite's packages in 10 files:",
        "  drizzle.config.ts",
        "  src/app/(app)/layout.tsx",
        "  src/app/(auth)/sign-in/page.tsx",
        "  src/app/layout.tsx",
        "  src/components/welcome.stories.tsx",
        "  src/components/welcome.tsx",
        "  src/lib/db.ts",
        "  tests/integration/routes.test.ts",
        "  tests/integration/user-create.test.ts",
        "  tests/unit/icons.test.ts",
        "stack-upgrade: stack.config.ts: written, with @wwchen/stack-auth's settings",
        `stack-upgrade: rewritten for @wwchen/stack ${stackVersion} in 5 files:`,
        "  src/app/(auth)/sign-in/page.tsx",
        "  src/db/schema.ts",
        "  src/lib/auth.ts",
        "  src/lib/env.ts",
        "  vitest.config.ts",
        "stack-upgrade: the template's comment on the stack's blocks reworded in 4 files:",
        "  .env.example",
        "  .gitignore",
        "  AGENTS.md",
        "  CLAUDE.md",
        'stack-upgrade: pnpm-workspace.yaml: minimumReleaseAgeExclude exempts every package of the stack by pattern, "@wwchen/*", in place of @wwchen/stack, @wwchen/stack-auth, @wwchen/stack-notify',
        "stack-upgrade: tests/integration/routes.test.ts:37: the health route runs its checks from @/stack/health and never imports @/lib/db, so this mock does not reach it: to keep the route off the database, mock @/stack/health's healthChecks, as the template's tests/integration/routes.test.ts does; to point its check at a test database, set DATABASE_URL",
        'stack-upgrade: tests/integration/routes.test.ts:153: a string names the command "sync-blocks", which `stack` runs as `stack sync`; renaming it to "sync" is optional',
      ].join("\n"),
    );
    expect(read(join(fixtures, "expected", "template-shaped"), "src/lib/env.ts")).toContain(
      "  fragments,\n",
    );
    const custom = join(fixtures, "expected", "custom-shaped");
    expect(read(custom, "src/lib/env.ts")).toContain("  fragments,\n");
    expect(read(custom, "src/lib/env.ts")).not.toContain("connectionsEnv");
    expect(read(custom, "package.json")).toContain(
      '"@wwchen/stack-connections": "<stack version>"',
    );
  });

  // The core's env defined TOKEN_ENCRYPTION_KEY before this release, so an app may read it without importing connections.
  for (const [name, file] of [
    ["reads", 'import { env } from "./env.ts";\n\nexport const key = env.TOKEN_ENCRYPTION_KEY;\n'],
    ["requires in production", 'export const required = ["TOKEN_ENCRYPTION_KEY"];\n'],
  ]) {
    it(`adds @wwchen/stack-connections where a file ${name} TOKEN_ENCRYPTION_KEY, and no import of connections`, async () => {
      const root = app("template-shaped", { extra: { "src/lib/key.ts": file } });
      expect((await upgrade(root)).code).toBe(0);
      expect(read(root, "package.json")).toContain(
        `"@wwchen/stack-connections": "${stackVersion}"`,
      );
      expect(read(root, "src/lib/env.ts")).toContain("  fragments,\n");
    });
  }

  it("changes nothing on an app already upgraded, and installs nothing", async () => {
    const root = app("already-upgraded");
    installModules(root);
    const before = snapshot(root);
    const { code: exit, out, pnpm } = await upgrade(root);
    expect(exit).toBe(0);
    expect(out).toBe("stack-upgrade: nothing to change");
    expect(pnpm).toEqual([]);
    expect(snapshot(root)).toEqual(before);
  });

  it("changes nothing on a second run", async () => {
    const root = app("custom-shaped");
    await upgrade(root);
    const once = snapshot(root);
    const second = await upgrade(root);
    expect(second.out).toBe("stack-upgrade: nothing to change");
    expect(second.pnpm).toEqual([]);
    expect(snapshot(root)).toEqual(once);
  });

  // The template is what the upgrade makes of an app with its shape, so Copier's task changes nothing on a new app.
  it("changes nothing in the example the template renders", async () => {
    const root = exampleCopy();
    const before = snapshot(root);
    const { code: exit, out, pnpm } = await upgrade(root);
    expect(exit).toBe(0);
    expect(out).toBe("stack-upgrade: nothing to change");
    expect(pnpm).toEqual([]);
    expect(snapshot(root)).toEqual(before);
  });

  describe("the template's comment in a block file", () => {
    const [gitignore] = BLOCK_FILE_COMMENTS.filter((c) => c.file === ".gitignore");
    const [claude] = BLOCK_FILE_COMMENTS.filter((c) => c.file === "CLAUDE.md");
    if (!gitignore || !claude) throw new Error("the .gitignore and CLAUDE.md comments");
    const ignores = (comment: string, eol = "\n") =>
      [comment, "", "# BEGIN:stack", "# END:stack", ""].join(eol);

    it("is the 0.9 template's text in the 0.9-shaped app", () => {
      for (const { file, template09 } of BLOCK_FILE_COMMENTS) {
        expect(read(join(fixtures, "template-shaped"), file), file).toContain(template09);
      }
    });

    it("takes this release's text, in the file's own line breaks", () => {
      expect(blockFileCommentEdit(ignores(gitignore.template09), gitignore)).toBe(
        ignores(gitignore.template),
      );
      expect(blockFileCommentEdit(ignores(gitignore.template09, "\r\n"), gitignore)).toBe(
        ignores(gitignore.template, "\r\n"),
      );
      const wrapped = `# App\r\n\r\n${claude.template09.replace("\n", "\r\n")}\r\n`;
      expect(blockFileCommentEdit(wrapped, claude)).toBe(`# App\r\n\r\n${claude.template}\r\n`);
    });

    it("leaves the app's own wording, a part of a line and a comment written twice", () => {
      for (const text of [
        ignores("# Our ignores go above the stack block."),
        ignores(`${gitignore.template09} And ours.`),
        ignores(`  ${gitignore.template09}`),
        `${ignores(gitignore.template09)}${gitignore.template09}\n`,
      ]) {
        expect(blockFileCommentEdit(text, gitignore)).toBe(text);
      }
    });
  });

  it("prints a to-do where the app depends on auth and has no src/lib/auth.ts", async () => {
    const root = app("custom-shaped");
    rmSync(join(root, "src/lib/auth.ts"));
    const { code: exit, out } = await upgrade(root);
    expect(exit).toBe(0);
    expect(out).toContain(
      "stack-upgrade: stack.config.ts: the app lists @wwchen/stack-auth, and has no src/lib/auth.ts; write a stack.config.ts whose default export is defineStack({ settings: [authSettings(",
    );
    expect(existsSync(join(root, "stack.config.ts"))).toBe(false);
  });
});

describe("what it leaves for a person", () => {
  const route = (options: string) => `import { apiHandler } from "@wwchen/stack/next";
import { auth } from "../../../lib/auth.ts";
import { shared } from "./options.ts";

${options}

export const GET = apiHandler(shared, async () => Response.json({ ok: true }));
`;
  const ROUTE = "src/app/api/report/route.ts";
  const cannotRead =
    "apiHandler's options are not an object literal the upgrade can read; pass gate: <auth>.gate({ admin }) in place of auth and admin";

  it("prints an apiHandler call whose options it cannot read, with file and line, and leaves it", async () => {
    const text = route("export const label = auth;");
    const root = app("already-upgraded", { extra: { [ROUTE]: text } });
    const todoFile = join(tempDir(), "todo.txt");
    const { code: exit, out } = await upgrade(root, {
      env: { STACK_UPGRADE_TODO_FILE: todoFile },
    });
    expect(exit).toBe(0);
    expect(read(root, ROUTE)).toBe(text);
    const line = `${ROUTE}:7: ${cannotRead}`;
    expect(out).toBe(`stack-upgrade: ${line}`);
    // The copier-update workflow lists the same lines in the upgrade PR.
    expect(readFileSync(todoFile, "utf8")).toBe(`${line}\n`);
  });

  describe("on an Actions run, where a workflow from an earlier release sets no to-do file", () => {
    const line = `${ROUTE}:7: ${cannotRead}`;

    it("appends the lines to the step summary under a heading, after what the step wrote", async () => {
      const root = app("already-upgraded", {
        extra: { [ROUTE]: route("export const label = auth;") },
      });
      const summary = join(tempDir(), "summary.md");
      writeFileSync(summary, "earlier\n");
      const { code: exit, out } = await upgrade(root, { env: { GITHUB_STEP_SUMMARY: summary } });
      expect(exit).toBe(0);
      expect(out).toBe(`stack-upgrade: ${line}`);
      expect(readFileSync(summary, "utf8")).toBe(`earlier\n### ${TODO_HEADING}\n\n- ${line}\n`);
    });

    it("says a summary it cannot write to, and still lists the lines", async () => {
      const root = app("already-upgraded", {
        extra: { [ROUTE]: route("export const label = auth;") },
      });
      const summary = join(tempDir(), "missing", "summary.md");
      const {
        code: exit,
        out,
        err,
      } = await upgrade(root, { env: { GITHUB_STEP_SUMMARY: summary } });
      expect(exit).toBe(0);
      expect(out).toBe(`stack-upgrade: ${line}`);
      expect(err).toContain(
        `could not add the lines to do by hand to the step summary (${summary})`,
      );
    });

    it("annotates each line on its file and line when GITHUB_ACTIONS is true", async () => {
      const root = app("already-upgraded", {
        extra: { [ROUTE]: route("export const label = auth;") },
      });
      const { code: exit, out } = await upgrade(root, { env: { GITHUB_ACTIONS: "true" } });
      expect(exit).toBe(0);
      expect(out).toBe(`stack-upgrade: ${line}\n::warning file=${ROUTE},line=7::${cannotRead}`);
    });

    it("writes neither outside Actions", async () => {
      const root = app("already-upgraded", {
        extra: { [ROUTE]: route("export const label = auth;") },
      });
      const { code: exit, out } = await upgrade(root, { env: { GITHUB_ACTIONS: "false" } });
      expect(exit).toBe(0);
      expect(out).toBe(`stack-upgrade: ${line}`);
    });

    it("words a line of several, a line with no file and one with no line number", () => {
      const todos = [
        "Biome could not format a.ts; run `pnpm lint:fix`.\nBiome said, of a.ts:\n  50% wrong",
        "stack.config.ts: add authCommands(…) to its packages",
        "src/a,b.ts:3: one: two",
      ];
      expect(todoSummary(todos)).toBe(
        [
          `### ${TODO_HEADING}`,
          "",
          "- Biome could not format a.ts; run `pnpm lint:fix`.",
          "- Biome said, of a.ts:",
          "  50% wrong",
          "- stack.config.ts: add authCommands(…) to its packages",
          "- src/a,b.ts:3: one: two",
          "",
        ].join("\n"),
      );
      expect(todos.map(annotation)).toEqual([
        "::warning::Biome could not format a.ts; run `pnpm lint:fix`.%0ABiome said, of a.ts:%0A  50%25 wrong",
        "::warning file=stack.config.ts::add authCommands(…) to its packages",
        "::warning file=src/a%2Cb.ts,line=3::one: two",
      ]);
    });
  });

  it("counts a line to do by hand in the file as Biome leaves it", async () => {
    // The rewritten POST outgrows its line, and Biome splits it over several above the GET.
    const text = route(
      'export const POST = apiHandler({ auth, admin: true, label: "POST /api/report" }, async () => Response.json({ ok: true }));',
    );
    const root = app("already-upgraded", { extra: { [ROUTE]: text } });
    installModules(root);
    const { code: exit, out } = await upgrade(root);
    expect(exit).toBe(0);
    const written = read(root, ROUTE);
    expect(written).toContain("gate: auth.gate({ admin: true })");
    const at = written.split("\n").findIndex((l) => l.startsWith("export const GET")) + 1;
    expect(at).toBeGreaterThan(7);
    expect(out).toContain(`stack-upgrade: ${ROUTE}:${at}: ${cannotRead}`);
  });

  it("counts a line to do by hand where Biome's import sorting moves it", async () => {
    // The namespace import sorts above the two its neighbour splits into, which share its specifier.
    const text = `import { clientIp, createAuth } from "@wwchen/stack-auth";
import { z } from "zod";
import * as auth from "@wwchen/stack-auth";

export const used = [clientIp, createAuth, z, auth.safeNext];
`;
    const root = app("already-upgraded", { extra: { "src/sorted.ts": text } });
    installModules(root);
    const { out } = await upgrade(root);
    const written = read(root, "src/sorted.ts").split("\n");
    const at = written.findIndex((l) => l.startsWith("import * as auth")) + 1;
    expect(at).not.toBe(4);
    expect(out).toContain(
      `stack-upgrade: src/sorted.ts:${at}: "@wwchen/stack-auth" is imported whole and the file uses safeNext or clientIp; import those from "@wwchen/stack/http"`,
    );
  });

  it("counts a line to do by hand in a declaration whose names Biome sorts, below lines it joins", async () => {
    const text = `import {
  createAuth,
} from "@wwchen/stack/auth";
export { stackGroups, stackEnvSchema } from "@wwchen/stack/env";

export const make = createAuth;
`;
    const root = app("already-upgraded", { extra: { "src/lib/reexport.ts": text } });
    installModules(root);
    const { out } = await upgrade(root);
    const written = read(root, "src/lib/reexport.ts").split("\n");
    expect(written).toContain('export { stackEnvSchema, stackGroups } from "@wwchen/stack/env";');
    const at = written.findIndex((l) => l.startsWith("export {")) + 1;
    expect(at).not.toBe(4);
    expect(out).toContain(
      `stack-upgrade: src/lib/reexport.ts:${at}: stackGroups, stackEnvSchema are not exported by @wwchen/stack/env in this release;`,
    );
  });

  it("rewrites an apiHandler call whose options are a const of the file, and says nothing on the next run", async () => {
    const text = `import { apiHandler } from "@wwchen/stack/next";
import { auth } from "../../../lib/auth.ts";

const options = { auth, admin: true, label: "GET /api/report" };

export const GET = apiHandler(options, async () => Response.json({ ok: true }));
export const POST = apiHandler(options, async () => Response.json({ ok: true }));
`;
    const root = app("already-upgraded", { extra: { [ROUTE]: text } });
    const first = await upgrade(root);
    expect(first.code).toBe(0);
    expect(read(root, ROUTE)).toBe(
      text.replace("{ auth, admin: true,", "{ gate: auth.gate({ admin: true }),"),
    );
    expect(first.out).toContain(`  ${ROUTE}`);
    expect((await upgrade(root)).out).toBe("stack-upgrade: nothing to change");
  });

  it("says nothing of a const of options that holds a gate", async () => {
    const text = `import { apiHandler } from "@wwchen/stack/next";
import { auth } from "../../../lib/auth.ts";

const options = { gate: auth.gate(), label: "GET /api/report" };

export const GET = apiHandler(options, async () => Response.json({ ok: true }));
`;
    const root = app("already-upgraded", { extra: { [ROUTE]: text } });
    expect((await upgrade(root)).out).toBe("stack-upgrade: nothing to change");
    expect(read(root, ROUTE)).toBe(text);
  });

  it("says nothing of auth mocked whole in a file that imports safeNext from the stack, and points it out while the file still moves", async () => {
    const settled = `import { safeNext } from "@wwchen/stack/http";
import { vi } from "vitest";

vi.mock("@wwchen/stack-auth", () => ({ createAuth: vi.fn() }));

export const next = safeNext("/");
`;
    const root = app("already-upgraded", { extra: { "tests/unit/next.test.ts": settled } });
    expect((await upgrade(root)).out).toBe("stack-upgrade: nothing to change");

    const moving = settled.replace("@wwchen/stack/http", "@wwchen/stack-auth");
    const other = app("already-upgraded", { extra: { "tests/unit/next.test.ts": moving } });
    const { out } = await upgrade(other);
    expect(read(other, "tests/unit/next.test.ts")).toContain('from "@wwchen/stack/http"');
    expect(out).toContain(
      'stack-upgrade: tests/unit/next.test.ts:4: "@wwchen/stack-auth" is imported whole and the file uses safeNext or clientIp; import those from "@wwchen/stack/http"',
    );
  });

  it("points out auth mocked whole on a run that moves safeNext in another file, and says nothing after", async () => {
    const mock = `import { vi } from "vitest";

vi.mock("@wwchen/stack-auth", async (orig) => ({ ...(await orig()), safeNext: vi.fn() }));
`;
    const go =
      'import { safeNext } from "@wwchen/stack-auth";\n\nexport const go = safeNext("/");\n';
    const root = app("already-upgraded", {
      extra: { "tests/unit/next.test.ts": mock, "src/go.ts": go },
    });
    const { out } = await upgrade(root);
    expect(read(root, "src/go.ts")).toBe(go.replace("@wwchen/stack-auth", "@wwchen/stack/http"));
    expect(read(root, "tests/unit/next.test.ts")).toBe(mock);
    expect(out).toContain(
      'stack-upgrade: tests/unit/next.test.ts:3: "@wwchen/stack-auth" is imported whole and the file uses safeNext or clientIp; import those from "@wwchen/stack/http"',
    );
    expect((await upgrade(root)).out).toBe("stack-upgrade: nothing to change");
  });

  it("points out auth read through a namespace for a moved name on every run", async () => {
    const text = `import * as auth from "@wwchen/stack-auth";

export const next = auth.safeNext("/");
`;
    const root = app("already-upgraded", { extra: { "src/next.ts": text } });
    const line =
      'stack-upgrade: src/next.ts:1: "@wwchen/stack-auth" is imported whole and the file uses safeNext or clientIp; import those from "@wwchen/stack/http"';
    expect((await upgrade(root)).out).toBe(line);
    expect((await upgrade(root)).out).toBe(line);
    expect(read(root, "src/next.ts")).toBe(text);
  });

  it("drops a split name the file imports and never uses, and imports no fragment for it", async () => {
    const text = `import { defineEnv, stackEnvSchema } from "@wwchen/stack/env";

export const define = defineEnv;
`;
    const root = app("already-upgraded", { extra: { "src/lib/define.ts": text } });
    expect((await upgrade(root)).code).toBe(0);
    expect(read(root, "src/lib/define.ts")).toBe(
      text.replace("{ defineEnv, stackEnvSchema }", "{ defineEnv }"),
    );
    const alone = app("already-upgraded", {
      extra: {
        "src/lib/alone.ts": 'import { stackEnvSchema } from "@wwchen/stack/env";\n\nexport {};\n',
      },
    });
    await upgrade(alone);
    expect(read(alone, "src/lib/alone.ts")).toBe("\nexport {};\n");
  });

  it("prints a re-export of a split name from @wwchen/stack/env, and one read through a namespace", async () => {
    const text = `import * as stackEnv from "@wwchen/stack/env";

export { stackEnvSchema } from "@wwchen/stack/env";
export const groups = stackEnv.stackGroups;
`;
    const root = app("already-upgraded", { extra: { "src/lib/reexport.ts": text } });
    const { out } = await upgrade(root);
    expect(read(root, "src/lib/reexport.ts")).toBe(text);
    const byHand =
      'move it onto defineEnv({ fragments, schema: { …the app\'s own } }), with `fragments` imported from "../stack/env.ts", by hand';
    expect(out).toBe(
      [
        `stack-upgrade: src/lib/reexport.ts:3: stackEnvSchema is not exported by @wwchen/stack/env in this release; ${byHand}`,
        `stack-upgrade: src/lib/reexport.ts:4: stackGroups is not exported by @wwchen/stack/env in this release; ${byHand}`,
      ].join("\n"),
    );
  });

  it("prints a vitest.config.ts that does not call the stack's preset", async () => {
    const config =
      'import { defineConfig } from "vitest/config";\n\nexport default defineConfig({});\n';
    const root = app("already-upgraded", { extra: { "vitest.config.ts": config } });
    const { out } = await upgrade(root);
    expect(read(root, "vitest.config.ts")).toBe(config);
    expect(out).toBe(
      'stack-upgrade: vitest.config.ts:1: it does not call stackVitestConfig from "@wwchen/stack/configs/vitest"; the app\'s tests get no package\'s test values, the database\'s closed-port DATABASE_URL among them, until it passes them: stackVitestConfig(…, { fragments }), with `fragments` imported from "./src/stack/env.ts"',
    );
  });

  describe("a comment the rewrite would leave false", () => {
    const vitest = (
      comment: string,
    ) => `import { stackVitestConfig } from "@wwchen/stack/configs/vitest";
import { defineConfig } from "vitest/config";

${comment}
export default defineConfig(stackVitestConfig({ test: { setupFiles: ["tests/setup.ts"] } }));
`;
    const env = (comment: string) => `import { defineEnv, stackEnvSchema } from "@wwchen/stack/env";

${comment}
export const env = defineEnv({ schema: { ...stackEnvSchema } });
`;

    it("prints a line for the app's own wording of one, and leaves the comment", async () => {
      const root = app("already-upgraded", {
        extra: {
          "vitest.config.ts": vitest("// Our preset, with its test-only secrets, and our setup."),
          "src/lib/env.ts": env("// The stack's variables plus ours, outside the stack block."),
        },
      });
      const { code: exit, out } = await upgrade(root);
      expect(exit).toBe(0);
      expect(read(root, "vitest.config.ts")).toContain(
        "// Our preset, with its test-only secrets, and our setup.\nexport default",
      );
      expect(read(root, "vitest.config.ts")).toContain("{ fragments })");
      expect(read(root, "src/lib/env.ts")).toContain("defineEnv({ fragments })");
      const lines = out.split("\n").filter((line) => line.includes("reword this comment"));
      expect(lines).toEqual([
        "stack-upgrade: src/lib/env.ts:4: reword this comment: each package gives its own variables (a fragment) and its own `.env.example` block",
        "stack-upgrade: vitest.config.ts:5: reword this comment: the preset takes each package's test values from the generated fragments, auth's test secret among them; there is no `authTestEnv`",
      ]);
    });

    it("prints a line for the app's own wording wrapped across its lines", async () => {
      const root = app("already-upgraded", {
        extra: {
          "src/lib/env.ts": env("/**\n * Our variables, outside the\n * stack block.\n */"),
        },
      });
      const { code: exit, out } = await upgrade(root);
      expect(exit).toBe(0);
      expect(out.split("\n").filter((line) => line.includes("reword this comment"))).toEqual([
        "stack-upgrade: src/lib/env.ts:4: reword this comment: each package gives its own variables (a fragment) and its own `.env.example` block",
      ]);
    });

    // Both calls climb to the one statement, which carries one comment: one edit of it, one line.
    it("rewrites two calls in one statement under one comment, and prints its line once", async () => {
      const twice = (comment: string) => `import { stackEnv } from "@wwchen/stack/env";

const ci = process.env.CI === "1";
${comment}
export const env = ci ? stackEnv() : stackEnv();
`;
      const template09 =
        "/**\n * The stack's variables plus this app's. Add a variable to `schema` (and `.env.example`, outside the stack block); add it to `productionRequired` if production cannot run without it.\n */";
      const template =
        "/**\n * Each composed package's variables (the generated `fragments`) plus this app's own. Add a variable to `schema` (and `.env.example`, outside the stack's blocks); add it to `productionRequired` if production cannot run without it.\n */";
      const fragments = "defineEnv({ fragments })";

      const ours = app("already-upgraded", { extra: { "src/lib/env.ts": twice(template09) } });
      const first = await upgrade(ours);
      expect(first.code).toBe(0);
      expect(first.out).not.toMatch(/src\/lib\/env\.ts:\d+/);
      expect(read(ours, "src/lib/env.ts")).toContain(
        `${template}\nexport const env = ci ? ${fragments} : ${fragments};\n`,
      );

      const own = app("already-upgraded", {
        extra: { "src/lib/env.ts": twice("// The stack's variables plus ours.") },
      });
      const { code: exit, out } = await upgrade(own);
      expect(exit).toBe(0);
      expect(read(own, "src/lib/env.ts")).toContain(
        `// The stack's variables plus ours.\nexport const env = ci ? ${fragments} : ${fragments};\n`,
      );
      expect(out.split("\n").filter((line) => line.includes("reword this comment"))).toEqual([
        "stack-upgrade: src/lib/env.ts:5: reword this comment: each package gives its own variables (a fragment) and its own `.env.example` block",
      ]);
    });

    it("leaves a comment that says nothing the rewrite makes false, and says nothing of it", async () => {
      const root = app("already-upgraded", {
        extra: { "vitest.config.ts": vitest("// The app's tests.") },
      });
      const { out } = await upgrade(root);
      expect(read(root, "vitest.config.ts")).toContain("// The app's tests.\nexport default");
      expect(out).not.toContain("reword this comment");
    });

    it("says nothing of one on a file it does not rewrite", async () => {
      const config = `${read(join(fixtures, "already-upgraded"), "vitest.config.ts").replace(
        "export default",
        "// The preset, with its test-only secrets.\nexport default",
      )}`;
      const root = app("already-upgraded", { extra: { "vitest.config.ts": config } });
      const { out } = await upgrade(root);
      expect(read(root, "vitest.config.ts")).toBe(config);
      expect(out).toBe("stack-upgrade: nothing to change");
    });
  });

  it("names the files Biome could not format, with the first lines of what it said", async () => {
    const root = app("custom-shaped", {
      untracked: { "node_modules/@biomejs/biome/package.json": "{}\n" },
    });
    const { code: exit, out } = await upgrade(root, {
      biomeCode: 1,
      biomeStderr:
        "biome.json:1:18 deserialize\n\n  \u001b[31m✖\u001b[0m Found an unknown key `bogus`.\n\n  > 1 │ { }\n  i Known keys:\n",
    });
    expect(exit).toBe(0);
    const paths =
      "src/app/api/admin/users/route.ts, src/app/api/status/route.ts, src/app/api/things/[id]/route.ts, src/lib/auth.ts, src/lib/db.ts, src/lib/env.ts, src/server/limits.ts, src/server/tokens.ts, stack.config.ts, vitest.config.ts";
    expect(out).toContain(
      [
        `stack-upgrade: Biome could not format ${paths}; run \`pnpm lint:fix\`.`,
        `stack-upgrade: Biome said, of ${paths}:`,
        "  biome.json:1:18 deserialize",
        "  ✖ Found an unknown key `bogus`.",
        "  > 1 │ { }",
      ].join("\n"),
    );
    expect(out).not.toContain("Known keys");
  });

  it("leaves a file whose rewrite does not parse as it was, and names it", () => {
    const original = "export const x = 1;\n";
    const breaks: FileEdit = () => ({ edits: [{ start: 0, end: 0, text: "(" }], todos: [] });
    const file = editFile(ts, "src/x.ts", original, [], [breaks]);
    expect(file.text).toBe(original);
    expect(file.release).toBe(false);
    expect(file.todos.map((todo) => todo.say(1))).toEqual([
      "src/x.ts: the upgrade's rewrite of it does not parse (Expression expected.), so it is left as it was; make this release's changes to it by hand",
    ]);
  });

  it("prints env.ts in another shape and leaves it", async () => {
    const env = `import { defineEnv, stackEnvSchema } from "@wwchen/stack/env";

const schema = { ...stackEnvSchema };

export const env = defineEnv({ schema });
`;
    const root = app("already-upgraded", { extra: { "src/lib/env.ts": env } });
    const { code: exit, out } = await upgrade(root);
    expect(exit).toBe(0);
    expect(read(root, "src/lib/env.ts")).toBe(env);
    expect(out).toBe(
      'stack-upgrade: src/lib/env.ts:3: stackEnvSchema is in a shape the upgrade does not rewrite; move it onto defineEnv({ fragments, schema: { …the app\'s own } }), with `fragments` imported from "../stack/env.ts", by hand',
    );
  });

  it("moves a bare stackEnv() onto defineEnv with no fields of its own", async () => {
    const env = `import { stackEnv } from "@wwchen/stack/env";

export const env = stackEnv();
`;
    const root = app("already-upgraded", { extra: { "src/lib/env.ts": env } });
    expect((await upgrade(root)).code).toBe(0);
    expect(read(root, "src/lib/env.ts")).toBe(`import { defineEnv } from "@wwchen/stack/env";
import { fragments } from "../stack/env.ts";

export const env = defineEnv({ fragments });
`);
  });

  it("lists a file with conflict markers and edits nothing in it", async () => {
    const PAGE = "src/app/(auth)/sign-in/page.tsx";
    const page = read(join(fixtures, "template-shaped"), PAGE);
    const conflicted = page.replace(
      /^(import \{ safeNext \}.*)$/m,
      '<<<<<<< ours\n$1\n=======\nimport { safeNext } from "@wwchen/stack/http";\n>>>>>>> theirs',
    );
    expect(conflicted).not.toBe(page);
    const root = app("template-shaped", { extra: { [PAGE]: conflicted } });
    const { code: exit, out } = await upgrade(root);
    expect(exit).toBe(0);
    expect(read(root, PAGE)).toBe(conflicted);
    expect(out).toContain(
      `stack-upgrade: ${PAGE}: resolve the merge conflict, then run the upgrade again`,
    );
    // The other files are still moved.
    expect(read(root, "src/lib/env.ts")).toContain("  fragments,\n");
  });

  it("prints an app field that a fragment also defines, with its file and line", async () => {
    const root = app("custom-shaped");
    const { code: exit, out } = await upgrade(root);
    expect(exit).toBe(0);
    expect(out).toContain(
      "stack-upgrade: src/lib/env.ts:10: EMAIL_FROM is defined by notifyEnv: remove the app's own, and set its value in the environment",
    );
    expect(read(root, "src/lib/env.ts").split("\n")[9]).toBe("    EMAIL_FROM: z.string().min(3),");
  });

  it("removes an app field a fragment defines when it is a plain string, saying what the app carries over", async () => {
    const env = [
      'import { defineEnv, stackEnvSchema, stackProductionRequired } from "@wwchen/stack/env";',
      'import { z } from "zod";',
      "",
      "export const env = defineEnv({",
      "  schema: {",
      "    ...stackEnvSchema,",
      '    EMAIL_FROM: z.string().default("Feed <no-reply@example.invalid>"),',
      "    // Where a magic link goes outside production.",
      "    MAGIC_LINK_SINK_PATH: z.string().optional(),",
      "    RESEND_API_KEY: z.string(),",
      "    BETTER_AUTH_SECRET: z.string().min(32),",
      "    FEED_URL: z.url(),",
      "  },",
      '  productionRequired: [...stackProductionRequired, "EMAIL_FROM"],',
      "});",
      "",
    ].join("\n");
    const root = app("custom-shaped", { extra: { "src/lib/env.ts": env } });
    const { code: exit, out } = await upgrade(root);
    expect(exit).toBe(0);
    const written = read(root, "src/lib/env.ts");
    for (const name of ["EMAIL_FROM:", "MAGIC_LINK_SINK_PATH:", "RESEND_API_KEY:"]) {
      expect(written).not.toContain(name);
    }
    expect(written).toContain(
      "  schema: {\n    // Where a magic link goes outside production.\n    BETTER_AUTH_SECRET: z.string().min(32),\n    FEED_URL: z.url(),\n  },\n",
    );
    const lineOf = (text: string) => written.split("\n").findIndex((l) => l.includes(text)) + 1;
    const line = lineOf("defineEnv({");
    const said = out.split("\n").filter((l) => l.includes("src/lib/env.ts:"));
    expect(said).toEqual([
      `stack-upgrade: src/lib/env.ts:${line}: EMAIL_FROM is defined by notifyEnv, so the upgrade removed the app's own field; its default, "Feed <no-reply@example.invalid>", no longer applies: set that value in the environment wherever the app relies on it`,
      `stack-upgrade: src/lib/env.ts:${line}: MAGIC_LINK_SINK_PATH is defined by notifyEnv, so the upgrade removed the app's own field; the comment that was above it stays: remove or reword it`,
      `stack-upgrade: src/lib/env.ts:${lineOf("BETTER_AUTH_SECRET")}: BETTER_AUTH_SECRET is defined by authEnv: remove the app's own, and set its value in the environment`,
    ]);
  });

  it("names a file that does not parse, and leaves it", async () => {
    const broken = 'import { safeNext } from "@wwchen/stack-auth";\nexport const x = (;\n';
    const root = app("already-upgraded", { extra: { "src/broken.ts": broken } });
    const { code: exit, out } = await upgrade(root);
    expect(exit).toBe(0);
    expect(read(root, "src/broken.ts")).toBe(broken);
    expect(out).toMatch(
      /^stack-upgrade: src\/broken\.ts:2: does not parse \(.+\); fix it, then run the upgrade again$/,
    );
  });
});

describe("refusals", () => {
  it("refuses when the installed @wwchen/stack is another version", async () => {
    const root = app("template-shaped", { installed: "0.9.0" });
    const before = snapshot(root);
    const { code: exit, err, pnpm } = await upgrade(root);
    expect(exit).toBe(1);
    expect(err).toBe(`Upgrade @wwchen/stack to ${stackVersion} first: 0.9.0 is installed.`);
    expect(pnpm).toEqual([]);
    expect(snapshot(root)).toEqual(before);
  });

  it("refuses when @wwchen/stack is not installed", async () => {
    const root = app("template-shaped");
    rmSync(join(root, "node_modules"), { recursive: true });
    const { code: exit, err } = await upgrade(root);
    expect(exit).toBe(1);
    expect(err).toBe(
      `Upgrade @wwchen/stack to ${stackVersion} first: it is not installed (run pnpm install).`,
    );
  });

  it("refuses any argument", async () => {
    const { code: exit, err } = await upgrade(app("template-shaped"), {
      args: ["--expect", "0.9.1"],
    });
    expect(exit).toBe(1);
    expect(err).toBe("usage: stack-upgrade (in the app's root, with no arguments)");
  });

  it("refuses a package.json with conflict markers", async () => {
    const pkg = read(join(fixtures, "template-shaped"), "package.json");
    const root = app("template-shaped", {
      extra: { "package.json": `<<<<<<< ours\n${pkg}=======\n${pkg}>>>>>>> theirs\n` },
    });
    const { code: exit, err } = await upgrade(root);
    expect(exit).toBe(1);
    expect(err).toBe("package.json: resolve the merge conflict, then run the upgrade again");
  });
});

describe("what the edits know of the stack", () => {
  it("is the stack's own version", () => {
    expect(OWN_VERSION).toBe(stackVersion);
  });

  // The database's fragment also defines local tooling's opt-ins, which 0.11's edit drops from the app's own schema.
  it("names each fragment where the app imports it, with the variables it defines", async () => {
    const require = createRequire(join(example, "package.json"));
    for (const fragment of Object.values(FRAGMENTS)) {
      const module = await import(pathToFileURL(require.resolve(fragment.from)).href);
      const defined = module[fragment.name] as { schema: Record<string, unknown> };
      const vars =
        fragment === FRAGMENTS.db ? [...fragment.vars, ...DB_TOOLING_VARS] : fragment.vars;
      expect(Object.keys(defined.schema).sort(), fragment.name).toEqual([...vars].sort());
    }
  });
});
