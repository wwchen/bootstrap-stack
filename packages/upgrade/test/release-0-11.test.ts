import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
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
  templateConfig,
  upgrade,
} from "./helpers/app.ts";

const fixtures = fileURLToPath(new URL("./fixtures/release-0-11/", import.meta.url));
/** A fixture app with the example's Biome config, so the files the upgrade writes are formatted as an app's are. */
const app = (fixture: string, opts: Parameters<typeof appFrom>[1] = {}) =>
  appFrom(join(fixtures, fixture), {
    ...opts,
    extra: { "biome.json": read(example, "biome.json"), ...opts.extra },
  });
/** An app of only `files`, on 0.10 unless its package.json says otherwise, with the template's stack.config.ts unless they hold one. */
const bare = (files: Record<string, string>) =>
  appFrom(tempDir(), { extra: { "stack.config.ts": templateConfig("minimal"), ...files } });
const pkg = (...names: string[]) =>
  `${JSON.stringify(
    {
      name: "bare",
      private: true,
      type: "module",
      dependencies: Object.fromEntries(names.map((name) => [name, "0.10.0"])),
    },
    null,
    2,
  )}\n`;
const dependencies = (root: string) =>
  (JSON.parse(read(root, "package.json")) as { dependencies: Record<string, string> }).dependencies;

/** The 0.10 template's stack.config.ts header. */
const HEADER_010 =
  "// The packages this app composes, for the `stack` CLI: their commands, build steps and doctor checks, and the marked blocks `stack sync-blocks` writes into AGENTS.md, CLAUDE.md, .gitignore and .env.example. Scaffolded once; the app's own from then on.";

describe("0.11's step", () => {
  it("moves @wwchen/stack/db, /db/env, /db/branches and /db/testing imports to @wwchen/stack-db", async () => {
    const check = `import { dbEnv } from "@wwchen/stack/db/env";\n\nexport const vars = Object.keys(dbEnv.schema);\n`;
    const root = app("custom-shaped", { extra: { "scripts/env-check.ts": check } });
    const { code, out } = await upgrade(root);
    expect(code).toBe(0);
    expect(read(root, "src/server/db.ts")).toContain(
      'import { createDb, isLoopbackUrl } from "@wwchen/stack-db";',
    );
    expect(read(root, "scripts/env-check.ts")).toBe(
      check.replace("@wwchen/stack/db/env", "@wwchen/stack-db/env"),
    );
    expect(read(root, "scripts/branch.ts")).toContain('import("@wwchen/stack-db/branches")');
    const test = read(root, "tests/integration/db.test.ts");
    expect(test).toContain('import type { TestDatabase } from "@wwchen/stack-db/testing";');
    expect(test).toContain('import { startTestDatabase } from "@wwchen/stack-db/testing";');
    expect(test).toContain('vi.mock("@wwchen/stack-db", ');
    expect(test).not.toContain("@wwchen/stack/db");
    expect(out).toContain(
      [
        "stack-upgrade: imports moved to the suite's packages in 5 files:",
        "  scripts/branch.ts",
        "  scripts/env-check.ts",
        "  src/env.ts",
        "  src/server/db.ts",
        "  tests/integration/db.test.ts",
      ].join("\n"),
    );
  });

  it("prints an import of 0.10's isolate module, which has no successor, and a database path the stack-db package does not export", async () => {
    const setup = 'import "@wwchen/stack/db/testing/isolate";\nimport "@wwchen/stack/db/pool";\n';
    const root = app("already-upgraded", { extra: { "tests/setup.ts": setup } });
    const { code, out } = await upgrade(root);
    expect(code).toBe(0);
    expect(read(root, "tests/setup.ts")).toBe(setup);
    expect(out).toBe(
      [
        "stack-upgrade: tests/setup.ts:1: \"@wwchen/stack/db/testing/isolate\" is not in this release: the stack's Vitest preset gives each package's test values from the generated fragments, the database's closed-port DATABASE_URL among them, once vitest.config.ts passes them (`stackVitestConfig(…, { fragments })`); remove it",
        'stack-upgrade: tests/setup.ts:2: "@wwchen/stack/db/pool" is not a path @wwchen/stack or @wwchen/stack-db exports; import it from "@wwchen/stack-db" or one of its subpaths (/env, /branches, /testing)',
      ].join("\n"),
    );
  });

  it("adds @wwchen/stack-db at the stack's version when the app uses the database, and not otherwise", async () => {
    const template = app("template-shaped");
    const { out } = await upgrade(template);
    expect(dependencies(template)["@wwchen/stack-db"]).toBe(stackVersion);
    expect(out).toContain(`stack-upgrade: package.json: added @wwchen/stack-db ${stackVersion}`);

    const importsIt = bare({
      "package.json": pkg("@wwchen/stack", "@wwchen/stack-fe", "@wwchen/stack-infra"),
      "src/lib/db.ts": 'export { createDb } from "@wwchen/stack/db";\n',
    });
    await upgrade(importsIt);
    expect(Object.keys(dependencies(importsIt))).toEqual([
      "@wwchen/stack",
      "@wwchen/stack-db",
      "@wwchen/stack-fe",
      "@wwchen/stack-infra",
    ]);

    const drizzle = bare({
      "package.json": pkg("@wwchen/stack", "@wwchen/stack-fe", "@wwchen/stack-infra"),
      "drizzle.config.ts": "export default {};\n",
    });
    await upgrade(drizzle);
    expect(dependencies(drizzle)["@wwchen/stack-db"]).toBe(stackVersion);

    const none = bare({
      "package.json": pkg("@wwchen/stack", "@wwchen/stack-fe", "@wwchen/stack-infra"),
      "src/app/page.tsx": "export default function Page() {\n  return null;\n}\n",
      // A comment is not a use.
      "src/lib/notes.ts": "// No @wwchen/stack/db here.\nexport {};\n",
    });
    const before = snapshot(none);
    const quiet = await upgrade(none);
    expect(quiet.out).toBe("stack-upgrade: nothing to change");
    expect(quiet.pnpm).toEqual([]);
    expect(snapshot(none)).toEqual(before);
  });

  it("rewrites stack.config.ts to settings, keeping auth's loader", async () => {
    const template = app("template-shaped");
    await upgrade(template);
    expect(read(template, "stack.config.ts")).toBe(templateConfig("basic"));

    const custom = app("custom-shaped");
    const { out } = await upgrade(custom);
    expect(read(custom, "stack.config.ts")).toBe(
      [
        "// Sign-in's commands load our auth object from the server folder.",
        'import { defineStack } from "@wwchen/stack";',
        'import { authSettings } from "@wwchen/stack-auth/stack";',
        "",
        "export default defineStack({",
        '  settings: [authSettings({ auth: () => import("./src/server/auth.ts").then((m) => m.auth) })],',
        "});",
        "",
      ].join("\n"),
    );
    expect(out).toContain(
      "stack-upgrade: stack.config.ts: rewritten to give @wwchen/stack-auth its settings; the packages come from package.json",
    );
  });

  it("writes the template's stack.config.ts for an app that lists auth and has none, and prints one whose auth object it cannot find", async () => {
    const root = app("template-shaped");
    rmSync(join(root, "stack.config.ts"));
    const { out } = await upgrade(root);
    expect(read(root, "stack.config.ts")).toBe(templateConfig("basic"));
    expect(out).toContain(
      "stack-upgrade: stack.config.ts: written, with @wwchen/stack-auth's settings",
    );

    const custom = app("custom-shaped");
    rmSync(join(custom, "stack.config.ts"));
    const missing = await upgrade(custom);
    expect(existsSync(join(custom, "stack.config.ts"))).toBe(false);
    expect(missing.out).toContain(
      'stack-upgrade: stack.config.ts: the app lists @wwchen/stack-auth, and has no src/lib/auth.ts; write a stack.config.ts whose default export is defineStack({ settings: [authSettings({ auth: () => import("<the file>").then((m) => m.<its auth object>) })] }), with authSettings from "@wwchen/stack-auth/stack", or every `stack` command refuses to run',
    );
  });

  it("gives auth its settings when the app lists auth and its config names no authCommands, and prints one whose auth object it cannot find", async () => {
    const config = [
      HEADER_010,
      'import { defineStack } from "@wwchen/stack";',
      'import { infra } from "@wwchen/stack-infra/stack";',
      'import { notify } from "@wwchen/stack-notify/stack";',
      "",
      "export default defineStack({",
      "  packages: [infra(), notify()],",
      "});",
      "",
    ].join("\n");
    const listed = pkg(
      "@wwchen/stack",
      "@wwchen/stack-infra",
      "@wwchen/stack-notify",
      "@wwchen/stack-auth",
    );
    const root = bare({
      "package.json": listed,
      "stack.config.ts": config,
      "src/lib/auth.ts": "export const auth = {};\n",
    });
    const { code, out } = await upgrade(root);
    expect(code).toBe(0);
    expect(read(root, "stack.config.ts")).toBe(templateConfig("basic"));
    expect(out).toContain(
      "stack-upgrade: stack.config.ts: rewritten to give @wwchen/stack-auth its settings; the packages come from package.json",
    );
    expect(out).not.toContain("deleted");
    const again = await upgrade(root);
    expect(read(root, "stack.config.ts")).toBe(templateConfig("basic"));
    expect(again.out).not.toContain("stack.config.ts");

    // Auth's object elsewhere: the config is left, and the line says what to write.
    const elsewhere = bare({
      "package.json": listed,
      "stack.config.ts": config,
      "src/server/auth.ts": "export const auth = {};\n",
    });
    const left = await upgrade(elsewhere);
    expect(read(elsewhere, "stack.config.ts")).toBe(config);
    expect(left.out).toContain(
      'stack-upgrade: stack.config.ts:7: the app lists @wwchen/stack-auth, and has no src/lib/auth.ts; make its default export defineStack({ settings: [authSettings({ auth: () => import("<the file>").then((m) => m.<its auth object>) })] }), with authSettings from "@wwchen/stack-auth/stack", or every `stack` command refuses to run',
    );
    expect(left.out).not.toContain("deleted");
  });

  it("gives a 0.10 config that no package takes settings from the template's", async () => {
    const config = [
      HEADER_010,
      'import { defineStack } from "@wwchen/stack";',
      'import { infra } from "@wwchen/stack-infra/stack";',
      'import { notify } from "@wwchen/stack-notify/stack";',
      "",
      "export default defineStack({",
      "  packages: [infra(), notify()],",
      "});",
      "",
    ].join("\n");
    const listed = pkg(
      "@wwchen/stack",
      "@wwchen/stack-fe",
      "@wwchen/stack-infra",
      "@wwchen/stack-notify",
    );
    const root = bare({ "package.json": listed, "stack.config.ts": config });
    const { code, out } = await upgrade(root);
    expect(code).toBe(0);
    expect(read(root, "stack.config.ts")).toBe(templateConfig("minimal"));
    expect(out).toBe(
      "stack-upgrade: stack.config.ts: rewritten as the template writes it; the packages come from package.json",
    );
    expect((await upgrade(root)).out).toBe("stack-upgrade: nothing to change");

    // A config with code or a comment of the app's own is left, and the line says what to do.
    for (const [own, line] of [
      ["export const ci = process.env.CI;\n\nexport default", 6],
      ["// Mail and secrets are all we use.\nexport default", 6],
    ] as const) {
      const text = config.replace("export default", own);
      const kept = bare({ "package.json": listed, "stack.config.ts": text });
      const left = await upgrade(kept);
      expect(read(kept, "stack.config.ts")).toBe(text);
      expect(left.out).toBe(
        `stack-upgrade: stack.config.ts:${line}: the upgrade leaves a config that holds code or a comment of the app's own: make its default export \`defineStack({ settings: [] })\` and remove the packages' imports; the packages come from package.json`,
      );
    }
  });

  it("keeps the app's own code and comments in a 0.10 config that gives auth its loader", async () => {
    const config = read(join(fixtures, "template-shaped"), "stack.config.ts").replace(
      "export default",
      '// Read by our deploy script.\nexport const region = "iad1";\n\nexport default',
    );
    const root = app("template-shaped", { extra: { "stack.config.ts": config } });
    await upgrade(root);
    const [header] = templateConfig("basic").split("\n");
    expect(read(root, "stack.config.ts")).toBe(
      [
        header,
        'import { defineStack } from "@wwchen/stack";',
        'import { authSettings } from "@wwchen/stack-auth/stack";',
        "",
        "// Read by our deploy script.",
        'export const region = "iad1";',
        "",
        "export default defineStack({",
        '  settings: [authSettings({ auth: () => import("./src/lib/auth.ts").then((m) => m.auth) })],',
        "});",
        "",
      ].join("\n"),
    );
  });

  it("env.ts takes the generated fragments, connections' among them, and drops ALLOW_REMOTE_DATABASE and ENV_FILE", async () => {
    const custom = app("custom-shaped");
    installModules(custom);
    await upgrade(custom);
    expect(read(custom, "src/env.ts")).toBe(
      [
        "// The fragments first, its own fields after.",
        'import { defineEnv } from "@wwchen/stack/env";',
        'import { z } from "zod";',
        'import { fragments } from "./stack/env.ts";',
        "",
        "export const env = defineEnv({",
        "  fragments,",
        "  schema: {",
        "    FEED_URL: z.url(),",
        "  },",
        '  productionRequired: ["FEED_URL"],',
        "});",
        "",
      ].join("\n"),
    );

    const template = app("template-shaped");
    await upgrade(template);
    const env = read(template, "src/lib/env.ts");
    expect(env).toContain('import { fragments } from "../stack/env.ts";');
    expect(env).toContain("  fragments,\n");
    expect(env).not.toMatch(/ALLOW_REMOTE_DATABASE|ENV_FILE|coreEnv|dbEnv|authEnv|notifyEnv/);
  });

  it("leaves an env.ts that lists only some packages' fragments, and prints one in a shape it cannot read", async () => {
    const some = `import { coreEnv, defineEnv } from "@wwchen/stack/env";\n\nexport const env = defineEnv({ fragments: [coreEnv], schema: {} });\n`;
    const root = app("already-upgraded", { extra: { "src/lib/env.ts": some } });
    expect((await upgrade(root)).out).toBe("stack-upgrade: nothing to change");
    expect(read(root, "src/lib/env.ts")).toBe(some);

    const built = `import { coreEnv, defineEnv } from "@wwchen/stack/env";\n\nconst list = [coreEnv];\nexport const env = defineEnv({ fragments: list.slice(), schema: {} });\n`;
    const other = app("already-upgraded", { extra: { "src/lib/env.ts": built } });
    const { out } = await upgrade(other);
    expect(read(other, "src/lib/env.ts")).toBe(built);
    expect(out).toBe(
      "stack-upgrade: src/lib/env.ts:4: defineEnv's fragments is not a list the upgrade can read; make it the generated `fragments`, imported from \"../stack/env.ts\", followed by any fragment of the app's own",
    );
  });

  it("vitest.config.ts passes fragments and drops authTestEnv", async () => {
    const custom = app("custom-shaped");
    installModules(custom);
    await upgrade(custom);
    expect(read(custom, "vitest.config.ts")).toBe(
      [
        'import { stackVitestConfig } from "@wwchen/stack/configs/vitest";',
        'import { defineConfig } from "vitest/config";',
        'import { fragments } from "./src/stack/env.ts";',
        "",
        "export default defineConfig(",
        "  stackVitestConfig(",
        '    { test: { setupFiles: ["tests/setup.ts"], env: { FEED_URL: "http://localhost/feed" } } },',
        "    { fragments },",
        "  ),",
        ");",
        "",
      ].join("\n"),
    );

    const template = app("template-shaped");
    installModules(template);
    await upgrade(template);
    expect(read(template, "vitest.config.ts")).toBe(
      read(join(repo, "template"), "vitest.config.ts"),
    );
  });

  it("keeps the layout of the preset's options where a comment is in them", async () => {
    const config = [
      'import { stackVitestConfig } from "@wwchen/stack/configs/vitest";',
      'import { defineConfig } from "vitest/config";',
      "",
      "export default defineConfig(",
      "  stackVitestConfig({",
      "    test: {",
      "      // The app's own setup runs after the preset's.",
      '      setupFiles: ["tests/setup.ts"],',
      "    },",
      "  }),",
      ");",
      "",
    ].join("\n");
    const root = app("already-upgraded", { extra: { "vitest.config.ts": config } });
    const { out } = await upgrade(root);
    expect(read(root, "vitest.config.ts")).toBe(
      config
        .replace(
          'from "@wwchen/stack/configs/vitest";\n',
          'from "@wwchen/stack/configs/vitest";\nimport { fragments } from "./src/stack/env.ts";\n',
        )
        .replace("  }),\n);", "  }, { fragments }),\n);"),
    );
    expect(out).toBe(
      `stack-upgrade: rewritten for @wwchen/stack ${stackVersion} in 1 file:\n  vitest.config.ts`,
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

  it("records each stack-owned file in stack.files.json and prints any other file at an owned path", async () => {
    const template = app("template-shaped");
    const { out } = await upgrade(template);
    expect(read(template, "stack.files.json")).toBe(
      `${JSON.stringify(
        {
          files: {
            ".claude/rules/stack-database.md": "@wwchen/stack-db",
            ".claude/rules/stack-ui.md": "@wwchen/stack",
            "next.config.ts": "@wwchen/stack",
            "src/app/(auth)/actions.ts": "@wwchen/stack-auth",
            "src/app/api/auth/[...all]/route.ts": "@wwchen/stack-auth",
            "src/app/api/health/route.ts": "@wwchen/stack",
            "src/proxy.ts": "@wwchen/stack-auth",
          },
        },
        null,
        2,
      )}\n`,
    );
    expect(out).toContain(
      [
        "stack-upgrade: stack.files.json: recorded, for `stack sync` to write, 7 files:",
        "  .claude/rules/stack-database.md",
        "  .claude/rules/stack-ui.md",
        "  next.config.ts",
        "  src/app/(auth)/actions.ts",
        "  src/app/api/auth/[...all]/route.ts",
        "  src/app/api/health/route.ts",
        "  src/proxy.ts",
      ].join("\n"),
    );
    // `stack sync` writes a recorded file whole, so no edit touches it.
    for (const path of ["src/proxy.ts", "src/app/(auth)/actions.ts", "next.config.ts"]) {
      expect(read(template, path), path).toBe(read(join(fixtures, "template-shaped"), path));
    }

    const custom = app("custom-shaped");
    const said = await upgrade(custom);
    expect(JSON.parse(read(custom, "stack.files.json"))).toEqual({
      files: { ".claude/rules/stack-ui.md": "@wwchen/stack" },
    });
    expect(read(custom, "next.config.ts")).toBe(
      read(join(fixtures, "custom-shaped"), "next.config.ts"),
    );
    expect(said.out).toContain(
      "stack-upgrade: next.config.ts:1: stack sync writes this file: move your code out of it or delete it, then run stack sync",
    );

    // Merged into the record, sorted, keeping what it holds; auth's paths only where the app lists auth.
    const record = `${JSON.stringify(
      {
        files: {
          "src/stack/env.ts": "@wwchen/stack",
          "src/app/api/health/route.ts": "@wwchen/stack",
        },
      },
      null,
      2,
    )}\n`;
    const merged = app("already-upgraded", {
      extra: {
        "stack.files.json": record,
        ".claude/rules/stack-database.md": read(
          join(fixtures, "template-shaped"),
          ".claude/rules/stack-database.md",
        ),
        "src/proxy.ts": "export function proxy() {\n  return undefined;\n}\n",
      },
    });
    const { out: mergedOut } = await upgrade(merged);
    expect(read(merged, "stack.files.json")).toBe(
      `${JSON.stringify(
        {
          files: {
            ".claude/rules/stack-database.md": "@wwchen/stack-db",
            "src/app/api/health/route.ts": "@wwchen/stack",
            "src/stack/env.ts": "@wwchen/stack",
          },
        },
        null,
        2,
      )}\n`,
    );
    expect(mergedOut).toBe(
      "stack-upgrade: stack.files.json: recorded, for `stack sync` to write, 1 file:\n  .claude/rules/stack-database.md",
    );
  });

  it("rewrites stack sync-blocks to stack sync in package.json scripts", async () => {
    const root = app("custom-shaped");
    const { out } = await upgrade(root);
    const { scripts } = JSON.parse(read(root, "package.json")) as {
      scripts: Record<string, string>;
    };
    expect(scripts).toEqual({
      test: "vitest run",
      "check:blocks": "pnpm exec stack sync --check",
      postinstall: "stack sync",
    });
    expect(out).toContain(
      "stack-upgrade: package.json: `stack sync-blocks` is `stack sync` in the scripts check:blocks, postinstall",
    );
    // Code that runs the CLI is pointed out, on every run while it names the command.
    const line =
      'stack-upgrade: tests/unit/blocks.test.ts:5: a string names the command "sync-blocks", which `stack` runs as `stack sync`; renaming it to "sync" is optional';
    expect(out).toContain(line);
    expect((await upgrade(root)).out).toContain(line);
  });

  it("points out a mock of @/lib/db around the health route, on every run while it is there", async () => {
    const health = (mock: string) =>
      [
        'import { expect, it, vi } from "vitest";',
        "",
        'it("answers 200 without a token", async () => {',
        `  ${mock}`,
        '  const { GET } = await import("@/app/api/health/route");',
        '  expect((await GET(new Request("http://localhost/api/health"))).status).toBe(200);',
        "});",
        "",
        'it("signs in", async () => {',
        '  vi.doMock("@/lib/db", () => ({ db: {} }));',
        '  await import("@/app/(auth)/actions");',
        "});",
        "",
      ].join("\n");
    const root = bare({
      "package.json": pkg("@wwchen/stack", "@wwchen/stack-infra"),
      "tests/old.test.ts": health('vi.doMock("@/lib/db", () => ({ db: {} }));'),
      "tests/new.test.ts": health(
        'vi.doMock("@/stack/health", () => ({ healthChecks: () => [] }));',
      ),
      // A helper that points the route at a test database through the mock.
      "tests/unit.test.ts": [
        'import { vi } from "vitest";',
        "",
        "async function call(db: unknown) {",
        '  vi.doMock("@/lib/db", () => ({ db, pool: { end: async () => {} } }));',
        '  const { GET } = await import("@/app/api/health/route");',
        '  return GET(new Request("http://localhost/api/health"));',
        "}",
        "",
        "export { call };",
        "",
      ].join("\n"),
    });
    const line =
      "stack-upgrade: tests/old.test.ts:4: the health route runs its checks from @/stack/health and never imports @/lib/db, so this mock does not reach it: to keep the route off the database, mock @/stack/health's healthChecks, as the template's tests/integration/routes.test.ts does; to point its check at a test database, set DATABASE_URL";
    const { out } = await upgrade(root);
    expect(out).toContain(line);
    // The mock in the test that does not load the health route, and the test that mocks its checks, are left alone.
    expect(out.split("\n").filter((l) => l.includes("this mock"))).toEqual([
      line,
      line.replace("tests/old.test.ts:4", "tests/unit.test.ts:4"),
    ]);
    expect((await upgrade(root)).out).toContain(line);
  });

  it("a file with conflict markers is a to-do and is not parsed", async () => {
    const conflict = (text: string) =>
      `<<<<<<< ours\n${text}=======\n${text.replace("export", "export const theirs = 1;\nexport")}>>>>>>> theirs\n`;
    const shaped = join(fixtures, "template-shaped");
    const vitest = conflict(read(shaped, "vitest.config.ts"));
    const config = conflict(read(shaped, "stack.config.ts"));
    const env = conflict(read(shaped, "src/lib/env.ts"));
    const record = '<<<<<<< ours\n{ "files": {} }\n=======\n{ "files": {} }\n>>>>>>> theirs\n';
    const root = app("template-shaped", {
      extra: {
        "vitest.config.ts": vitest,
        "stack.config.ts": config,
        "src/lib/env.ts": env,
        "stack.files.json": record,
      },
    });
    const { code, out } = await upgrade(root);
    expect(code).toBe(0);
    expect(read(root, "vitest.config.ts")).toBe(vitest);
    expect(read(root, "stack.config.ts")).toBe(config);
    expect(read(root, "src/lib/env.ts")).toBe(env);
    expect(read(root, "stack.files.json")).toBe(record);
    for (const path of [
      "src/lib/env.ts",
      "vitest.config.ts",
      "stack.config.ts",
      "stack.files.json",
    ]) {
      expect(out).toContain(
        `stack-upgrade: ${path}: resolve the merge conflict, then run the upgrade again`,
      );
    }
    expect(out).not.toContain("does not parse");
    // The other files are still moved.
    expect(read(root, "src/lib/db.ts")).toContain('from "@wwchen/stack-db"');
  });

  for (const fixture of ["template-shaped", "custom-shaped"]) {
    it(`each fixture matches expected/, and a second run changes nothing: ${fixture}`, async () => {
      const root = app(fixture);
      installModules(root);
      const before = snapshot(root);
      const first = await upgrade(root);
      expect(first.err).toBe("");
      expect(first.code).toBe(0);
      const expected = join(fixtures, "expected", fixture);
      const edited = changed(before, snapshot(root));
      expect(edited).toEqual(filesIn(expected));
      for (const path of edited) expect(read(root, path), path).toBe(expectedText(expected, path));
      expect(first.pnpm.at(-1)).toEqual(["--dir", root, "install", "--no-frozen-lockfile"]);

      const once = snapshot(root);
      const second = await upgrade(root);
      expect(second.code).toBe(0);
      expect(second.pnpm).toEqual([]);
      expect(snapshot(root)).toEqual(once);
      // A second run says only the lines said on every run while what they point at is there.
      const firstLines = first.out.split("\n");
      for (const line of second.out.split("\n")) {
        expect(line).toMatch(/^stack-upgrade: \S+:\d+: /);
        expect(firstLines).toContain(line);
      }
    });
  }

  it("changes nothing on an app already moved, and installs nothing", async () => {
    const root = app("already-upgraded");
    installModules(root);
    const before = snapshot(root);
    const { code, out, pnpm } = await upgrade(root);
    expect(code).toBe(0);
    expect(out).toBe("stack-upgrade: nothing to change");
    expect(pnpm).toEqual([]);
    expect(snapshot(root)).toEqual(before);
  });

  // The template is what the upgrade makes of an app with its shape, so Copier's task changes nothing on a new app, and adds no package it does not use.
  for (const name of ["basic", "minimal"]) {
    it(`changes nothing in the example the template renders: ${name}`, async () => {
      const root = exampleCopy(name);
      const before = snapshot(root);
      const { code, out, pnpm } = await upgrade(root);
      expect(code).toBe(0);
      expect(out).toBe("stack-upgrade: nothing to change");
      expect(pnpm).toEqual([]);
      expect(snapshot(root)).toEqual(before);
    });
  }
});
