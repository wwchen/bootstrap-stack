import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { addsConnections } from "../src/release-0-13/index.ts";
import {
  appFrom,
  changed,
  expectedText,
  filesIn,
  read,
  snapshot,
  stackVersion,
  tempDir,
  templateConfig,
  upgrade,
} from "./helpers/app.ts";

const fixtures = fileURLToPath(new URL("./fixtures/release-0-13/", import.meta.url));
const fixtures0_10 = fileURLToPath(new URL("./fixtures/release-0-10/", import.meta.url));

/** A fixture app on 0.12, with `extra` files over it. */
const app = (fixture: string, extra: Record<string, string> = {}) =>
  appFrom(join(fixtures, fixture), { extra });
/** The files of a fixture directory, path -> text. */
const filesOf = (dir: string) =>
  Object.fromEntries(filesIn(dir).map((path) => [path, read(dir, path)]));
/** An app of only `files` and the template's stack.config.ts. */
const bare = (files: Record<string, string>) =>
  appFrom(tempDir(), { extra: { "stack.config.ts": templateConfig("minimal"), ...files } });
const pkg = (version: string, ...names: string[]) =>
  `${JSON.stringify(
    {
      name: "bare",
      private: true,
      type: "module",
      dependencies: Object.fromEntries(names.map((name) => [name, version])),
    },
    null,
    2,
  )}\n`;
const dependencies = (root: string) =>
  (JSON.parse(read(root, "package.json")) as { dependencies: Record<string, string> }).dependencies;
/** An app on 0.12's packages with the database. */
const on0_12 = (...more: string[]) =>
  pkg(
    "0.12.0",
    "@wwchen/stack",
    "@wwchen/stack-db",
    "@wwchen/stack-fe",
    "@wwchen/stack-infra",
    ...more,
  );

const ENV = "src/lib/env.ts";
const ADDED = `stack-upgrade: package.json: added @wwchen/stack-connections ${stackVersion}`;
const REFUSED =
  "This app uses connected accounts (@wwchen/stack-connections), which keep their tokens in the database: add @wwchen/stack-db first, or drop the connected-accounts code, then run the upgrade again. Nothing was changed.";

/** Runs the upgrade on a fixture app and checks every file it changed against `expected/<name>`. */
async function expectMoved(root: string, name: string) {
  const before = snapshot(root);
  const run = await upgrade(root);
  expect(run.err).toBe("");
  expect(run.code).toBe(0);
  const expected = join(fixtures, "expected", name);
  const edited = changed(before, snapshot(root));
  expect(edited).toEqual(filesIn(expected));
  for (const path of edited) expect(read(root, path), path).toBe(expectedText(expected, path));
  return run;
}

describe("0.13's step", () => {
  it("adds the package for an old path, or for the variable on an app from before 0.10", () => {
    const facts = (referencesOldPath: boolean, namesKey: boolean, listedInfraBefore: boolean) => ({
      referencesOldPath,
      namesKey,
      listedInfraBefore,
    });
    expect(addsConnections(facts(true, false, true))).toBe(true);
    expect(addsConnections(facts(false, true, false))).toBe(true);
    expect(addsConnections(facts(false, true, true))).toBe(false);
    expect(addsConnections(facts(false, false, false))).toBe(false);
  });

  it("moves a 0.12 app that uses the whole flow", async () => {
    const root = app("whole-flow");
    const { out, pnpm } = await expectMoved(root, "whole-flow");
    expect(out).toBe(
      [
        ADDED,
        "stack-upgrade: imports moved to the suite's packages in 5 files:",
        "  src/db/schema.ts",
        "  src/lib/connections.ts",
        "  src/lib/env.ts",
        "  src/lib/providers/example.ts",
        "  tests/unit/tokens.test.ts",
        `stack-upgrade: rewritten for @wwchen/stack ${stackVersion} in 1 file:`,
        `  ${ENV}`,
      ].join("\n"),
    );
    expect(pnpm.at(-1)).toEqual(["--dir", root, "install", "--no-frozen-lockfile"]);
  });

  it("moves a 0.12 app that imports only connectionsEnv and keeps its productionRequired", async () => {
    const root = app("token-only");
    await expectMoved(root, "token-only");
    expect(read(root, ENV)).toContain('productionRequired: ["TOKEN_ENCRYPTION_KEY"],');
  });

  it("keeps an app's own fragment after fragments", async () => {
    for (const from of ["@wwchen/stack/connections/env", "@wwchen/stack-connections/env"]) {
      const env = [
        `import { connectionsEnv as tokens } from "${from}";`,
        'import { defineEnv } from "@wwchen/stack/env";',
        'import { fragments } from "../stack/env.ts";',
        'import { appEnv } from "./app-env.ts";',
        "",
        "export const env = defineEnv({ fragments: [...fragments, tokens, appEnv] });",
        "",
      ].join("\n");
      const root = bare({ "package.json": on0_12("@wwchen/stack-connections"), [ENV]: env });
      const { code } = await upgrade(root);
      expect(code, from).toBe(0);
      expect(read(root, ENV), from).toBe(
        [
          'import { defineEnv } from "@wwchen/stack/env";',
          'import { fragments } from "../stack/env.ts";',
          'import { appEnv } from "./app-env.ts";',
          "",
          "export const env = defineEnv({ fragments: [...fragments, appEnv] });",
          "",
        ].join("\n"),
      );
    }
  });

  it("says to reword the app's own comment on the call when it names connectionsEnv", async () => {
    const env = (comment: string) =>
      [
        'import { connectionsEnv } from "@wwchen/stack/connections/env";',
        'import { defineEnv } from "@wwchen/stack/env";',
        'import { fragments } from "../stack/env.ts";',
        "",
        comment,
        "export const env = defineEnv({ fragments: [...fragments, connectionsEnv] });",
        "",
      ].join("\n");
    const named =
      "/**\n * Each package's variables, the token key (`connectionsEnv`) and this app's.\n */";
    const root = bare({ "package.json": on0_12(), [ENV]: env(named) });
    const { code, out } = await upgrade(root);
    expect(code).toBe(0);
    expect(read(root, ENV)).toContain(named);
    expect(out.split("\n").filter((line) => line.includes(`${ENV}:`))).toEqual([
      `stack-upgrade: ${ENV}:4: reword this comment: it names \`connectionsEnv\`, which the generated \`fragments\` carries once the app lists @wwchen/stack-connections, so the env lists it nowhere else`,
    ]);

    const other = bare({ "package.json": on0_12(), [ENV]: env("// The app's env.") });
    expect((await upgrade(other)).out).not.toContain("reword this comment");
  });

  it("says what to do with a list it cannot read", async () => {
    const env = [
      'import { connectionsEnv } from "@wwchen/stack/connections/env";',
      'import { defineEnv } from "@wwchen/stack/env";',
      'import { fragments } from "../stack/env.ts";',
      "",
      "const build = () => [...fragments, connectionsEnv];",
      "",
      "export const env = defineEnv({ fragments: build() });",
      "",
    ].join("\n");
    const root = bare({ "package.json": on0_12(), [ENV]: env });
    const { code, out } = await upgrade(root);
    expect(code).toBe(0);
    expect(read(root, ENV)).toBe(
      env.replace("@wwchen/stack/connections/env", "@wwchen/stack-connections/env"),
    );
    const said = out.split("\n").filter((line) => line.includes(`${ENV}:`));
    expect(said).toEqual([
      `stack-upgrade: ${ENV}:7: defineEnv's fragments is not a list the upgrade can read; make it the generated \`fragments\`, imported from "../stack/env.ts", followed by any fragment of the app's own, without connectionsEnv: \`fragments\` carries it, and with it listed again defineEnv throws "TOKEN_ENCRYPTION_KEY is defined twice" when the app starts`,
    ]);
    expect(said[0]).toContain("TOKEN_ENCRYPTION_KEY is defined twice");
  });

  it("points out a subpath the package does not export, and an old path in a string", async () => {
    const text = [
      'import { encryptToken } from "@wwchen/stack/connections/crypto";',
      'const name = "@wwchen/stack/connections";',
      "export { encryptToken, name };",
      "",
    ].join("\n");
    const root = bare({ "package.json": on0_12(), "src/a.ts": text });
    const { code, out } = await upgrade(root);
    expect(code).toBe(0);
    expect(read(root, "src/a.ts")).toBe(text);
    expect(out).toBe(
      [
        ADDED,
        'stack-upgrade: src/a.ts:1: "@wwchen/stack/connections/crypto" is not a path @wwchen/stack-connections exports; import it from "@wwchen/stack-connections" or "@wwchen/stack-connections/env"',
        'stack-upgrade: src/a.ts:2: a string names "@wwchen/stack/connections" outside an import, a path @wwchen/stack does not export; if it names the module, change it to "@wwchen/stack-connections"',
      ].join("\n"),
    );
  });

  it("takes a 0.11 app through 0.12 and 0.13", async () => {
    const overlay = join(fixtures, "whole-flow-0-11");
    const root = app("whole-flow", filesOf(overlay));
    const before = snapshot(root);
    const { code, err, out } = await upgrade(root);
    expect(err).toBe("");
    expect(code).toBe(0);
    const expected0_12 = join(fixtures, "expected", "whole-flow");
    const expected0_11 = join(fixtures, "expected", "whole-flow-0-11");
    const edited = changed(before, snapshot(root));
    expect(edited).toEqual(
      [...new Set([...filesIn(expected0_12), ...filesIn(expected0_11)])].sort(),
    );
    for (const path of edited) {
      const dir = filesIn(expected0_11).includes(path) ? expected0_11 : expected0_12;
      expect(read(root, path), path).toBe(expectedText(dir, path));
    }
    expect(out.split("\n")[0]).toBe(
      `stack-upgrade: package.json: added @wwchen/stack-connections ${stackVersion}, @wwchen/stack-fe ${stackVersion}`,
    );
  });

  it("takes a 0.9 app that names TOKEN_ENCRYPTION_KEY to fragments", async () => {
    const root = appFrom(join(fixtures0_10, "template-shaped"), {
      extra: {
        "src/lib/key.ts":
          'import { env } from "./env.ts";\n\nexport const key = env.TOKEN_ENCRYPTION_KEY;\n',
      },
    });
    const { code, err } = await upgrade(root);
    expect(err).toBe("");
    expect(code).toBe(0);
    expect(dependencies(root)["@wwchen/stack-connections"]).toBe(stackVersion);
    expect(read(root, ENV)).toMatch(/defineEnv\(\{\n {2}fragments,\n/);
    for (const [path, text] of Object.entries(snapshot(root))) {
      expect(text, path).not.toMatch(/@wwchen\/stack\/connections/);
    }
  });

  it("adds nothing to an app on 0.13 that names TOKEN_ENCRYPTION_KEY in its own code", async () => {
    const root = bare({
      "package.json": on0_12(),
      [ENV]: [
        'import { defineEnv } from "@wwchen/stack/env";',
        'import { z } from "zod";',
        'import { fragments } from "../stack/env.ts";',
        "",
        "export const env = defineEnv({ fragments, schema: { TOKEN_ENCRYPTION_KEY: z.string().optional() } });",
        "",
      ].join("\n"),
      "src/lib/key.ts":
        'import { env } from "./env.ts";\n\nexport const key = env.TOKEN_ENCRYPTION_KEY;\n',
    });
    const before = snapshot(root);
    const { code, out, pnpm } = await upgrade(root);
    expect(code).toBe(0);
    expect(out).toBe("stack-upgrade: nothing to change");
    expect(pnpm).toEqual([]);
    expect(snapshot(root)).toEqual(before);
    expect(dependencies(root)).not.toHaveProperty("@wwchen/stack-connections");
  });

  it("refuses an app that uses connections without the database, changing nothing", async () => {
    const root = bare({
      "package.json": pkg("0.11.0", "@wwchen/stack", "@wwchen/stack-infra"),
      "src/lib/connections.ts":
        'import { createConnections } from "@wwchen/stack/connections";\n\nexport const make = createConnections;\n',
      "src/app/layout.tsx": 'import "@wwchen/stack/ui/globals.css";\n',
    });
    const before = snapshot(root);
    const { code, err, out, pnpm } = await upgrade(root);
    expect(code).toBe(1);
    expect(err).toBe(REFUSED);
    expect(err).toContain("@wwchen/stack-db");
    expect(out).toBe("");
    expect(pnpm).toEqual([]);
    expect(snapshot(root)).toEqual(before);

    // A 0.10 app that gets the database from 0.11's step in the same run.
    const db = bare({
      "package.json": pkg("0.10.0", "@wwchen/stack", "@wwchen/stack-infra"),
      "src/lib/db.ts":
        'import { createDb } from "@wwchen/stack/db";\n\nexport const db = createDb;\n',
      "src/lib/connections.ts":
        'import { createConnections } from "@wwchen/stack/connections";\n\nexport const make = createConnections;\n',
    });
    const moved = await upgrade(db);
    expect(moved.err).toBe("");
    expect(moved.code).toBe(0);
    expect(dependencies(db)).toMatchObject({
      "@wwchen/stack-connections": stackVersion,
      "@wwchen/stack-db": stackVersion,
    });
  });

  it("changes nothing on a second run", async () => {
    for (const fixture of ["whole-flow", "token-only"]) {
      const root = app(fixture);
      expect((await upgrade(root)).code).toBe(0);
      const once = snapshot(root);
      const second = await upgrade(root);
      expect(second.code, fixture).toBe(0);
      expect(second.out, fixture).toBe("stack-upgrade: nothing to change");
      expect(second.pnpm, fixture).toEqual([]);
      expect(snapshot(root), fixture).toEqual(once);
    }
  });

  it("says nothing to an app already moved", async () => {
    const root = bare({
      "package.json": on0_12("@wwchen/stack-connections"),
      [ENV]: [
        'import { defineEnv } from "@wwchen/stack/env";',
        'import { fragments } from "../stack/env.ts";',
        'import { appEnv } from "./app-env.ts";',
        "",
        "export const env = defineEnv({",
        "  fragments: [...fragments, appEnv],",
        '  productionRequired: ["TOKEN_ENCRYPTION_KEY"],',
        "});",
        "",
      ].join("\n"),
      "src/lib/connections.ts":
        'import { createConnections } from "@wwchen/stack-connections";\nimport { connectionsEnv } from "@wwchen/stack-connections/env";\n\nexport const make = [createConnections, connectionsEnv];\n',
    });
    const before = snapshot(root);
    const { code, out, pnpm } = await upgrade(root);
    expect(code).toBe(0);
    expect(out).toBe("stack-upgrade: nothing to change");
    expect(pnpm).toEqual([]);
    expect(snapshot(root)).toEqual(before);
  });
});
