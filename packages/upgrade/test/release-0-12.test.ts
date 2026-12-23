import { join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import {
  appFrom,
  changed,
  expectedText,
  filesIn,
  installModules,
  read,
  repo,
  snapshot,
  stackSync,
  stackVersion,
  tempDir,
  templateConfig,
  upgrade,
} from "./helpers/app.ts";

const fixtures = fileURLToPath(new URL("./fixtures/release-0-12/", import.meta.url));
/** A fixture app. Each carries its own biome.json, which this release's step reads. */
const app = (fixture: string) => appFrom(join(fixtures, fixture));

/** An app of only `files`, on 0.11 unless its package.json says otherwise, with the template's stack.config.ts. */
const bare = (files: Record<string, string>, opts: Parameters<typeof appFrom>[1] = {}) =>
  appFrom(tempDir(), {
    ...opts,
    extra: { "stack.config.ts": templateConfig("minimal"), ...files },
  });
const pkg = (...names: string[]) =>
  `${JSON.stringify(
    {
      name: "bare",
      private: true,
      type: "module",
      dependencies: Object.fromEntries(names.map((name) => [name, "0.11.0"])),
    },
    null,
    2,
  )}\n`;
const dependencies = (root: string) =>
  (JSON.parse(read(root, "package.json")) as { dependencies: Record<string, string> }).dependencies;
/** An app on 0.12's packages already, so a run says only what its files hold. */
const onFe = () => pkg("@wwchen/stack", "@wwchen/stack-fe", "@wwchen/stack-infra");

/** A file that names the five moved specifiers, across the forms a module is referred to in. */
const SPECIFIERS = [
  'import { Button } from "@wwchen/stack/ui";',
  'import { checkIcons } from "@wwchen/stack/ui/icons";',
  'import "@wwchen/stack/ui/globals.css";',
  'import "@wwchen/stack/ui/app.css";',
  'import { vi } from "vitest";',
  "",
  'export { PHONE } from "@wwchen/stack/storybook";',
  'export const ui = await import("@wwchen/stack/ui");',
  'vi.mock("@wwchen/stack/ui", () => ({}));',
  'vi.mock("@wwchen/stack/storybook");',
  "export { Button, checkIcons };",
  "",
].join("\n");

const GLOBALS = "src/app/globals.css";
const RECORD = "stack.files.json";
const DEPLOY = "storybook-deploy/vercel.json";
/** An app's stack.files.json: each path it records, with the package that owns it. */
const owners = (root: string) =>
  (JSON.parse(read(root, RECORD)) as { files: Record<string, string> }).files;
/** A record of 0.11's, naming one generated module. */
const RECORD_011 = `${JSON.stringify({ files: { "src/stack/env.ts": "@wwchen/stack" } }, null, 2)}\n`;
/** What the upgrade says of a file at an owned path that it does not recognise as the stack's. */
const notOwned = (path: string) =>
  `stack-upgrade: ${path}:1: stack sync writes this file: move your code out of it or delete it, then run stack sync`;

/** What a run on each fixture says, past the package it adds: fe's two files recorded, the files whose imports move, and biome.json where it extends the core's config. */
const SAID: Record<string, { moved: string[]; biome: boolean }> = {
  "template-shaped": {
    moved: [
      ".storybook/preview.tsx",
      "src/app/(app)/layout.tsx",
      "src/app/(auth)/sign-in/page.tsx",
      "src/app/globals.css",
      "src/app/layout.tsx",
      "src/components/welcome.stories.tsx",
      "src/components/welcome.tsx",
      "tests/unit/icons.test.ts",
    ],
    biome: true,
  },
  "custom-shaped": { moved: ["src/app/layout.tsx", "tests/unit/icons.test.ts"], biome: false },
};

describe("0.12's step", () => {
  it("adds @wwchen/stack-fe at the stack's version to every app", async () => {
    const root = bare({ "package.json": pkg("@wwchen/stack") });
    const { code, out } = await upgrade(root);
    expect(code).toBe(0);
    expect(dependencies(root)).toEqual({
      "@wwchen/stack": "0.11.0",
      "@wwchen/stack-fe": stackVersion,
      "@wwchen/stack-infra": stackVersion,
    });
    expect(out).toContain(
      `stack-upgrade: package.json: added @wwchen/stack-fe ${stackVersion}, @wwchen/stack-infra ${stackVersion}`,
    );
  });

  it("moves the five UI specifiers in imports, re-exports, side-effect and dynamic imports and vi.mock", async () => {
    const root = bare({ "package.json": onFe(), "src/a.tsx": SPECIFIERS });
    const { code, out } = await upgrade(root);
    expect(code).toBe(0);
    expect(read(root, "src/a.tsx")).toBe(
      [
        'import { Button } from "@wwchen/stack-fe";',
        'import { checkIcons } from "@wwchen/stack-fe/icons";',
        'import "@wwchen/stack-fe/globals.css";',
        'import "@wwchen/stack-fe/app.css";',
        'import { vi } from "vitest";',
        "",
        'export { PHONE } from "@wwchen/stack-fe/storybook";',
        'export const ui = await import("@wwchen/stack-fe");',
        'vi.mock("@wwchen/stack-fe", () => ({}));',
        'vi.mock("@wwchen/stack-fe/storybook");',
        "export { Button, checkIcons };",
        "",
      ].join("\n"),
    );
    expect(out).toBe(
      "stack-upgrade: imports moved to the suite's packages in 1 file:\n  src/a.tsx",
    );
  });

  it("prints a UI subpath fe does not export and an old path in a string", async () => {
    const text = [
      'import { x } from "@wwchen/stack/ui/theme";',
      'import { y } from "@wwchen/stack/storybook/decorators";',
      'const p = "@wwchen/stack/ui";',
      "export { p, x, y };",
      "",
    ].join("\n");
    const root = bare({ "package.json": onFe(), "src/a.ts": text });
    const { code, out } = await upgrade(root);
    expect(code).toBe(0);
    expect(read(root, "src/a.ts")).toBe(text);
    expect(out).toBe(
      [
        'stack-upgrade: src/a.ts:1: "@wwchen/stack/ui/theme" is not a path @wwchen/stack or @wwchen/stack-fe exports; import it from "@wwchen/stack-fe" or one of its subpaths (/icons, /storybook, /globals.css, /app.css)',
        'stack-upgrade: src/a.ts:2: "@wwchen/stack/storybook/decorators" is not a path @wwchen/stack or @wwchen/stack-fe exports; import it from "@wwchen/stack-fe" or one of its subpaths (/icons, /storybook, /globals.css, /app.css)',
        'stack-upgrade: src/a.ts:3: a string names "@wwchen/stack/ui" outside an import, a path @wwchen/stack does not export; if it names the module, change it to "@wwchen/stack-fe"',
      ].join("\n"),
    );
    // Said on every run while it is there.
    expect((await upgrade(root)).out).toBe(out);
  });

  it("moves the stack's CSS in each @import form and leaves comments", async () => {
    const css = [
      "/* Import @wwchen/stack/ui/globals.css after Tailwind. */",
      '@import "tailwindcss";',
      '@import "@wwchen/stack/ui/globals.css";',
      "@import '@wwchen/stack/ui/app.css' layer(lds);",
      '@import url("@wwchen/stack/ui/globals.css");',
      "@import url('@wwchen/stack/ui/app.css');",
      "",
    ].join("\n");
    const root = bare({ "package.json": onFe(), [GLOBALS]: css });
    const { code, out } = await upgrade(root);
    expect(code).toBe(0);
    expect(read(root, GLOBALS)).toBe(
      [
        "/* Import @wwchen/stack/ui/globals.css after Tailwind. */",
        '@import "tailwindcss";',
        '@import "@wwchen/stack-fe/globals.css";',
        "@import '@wwchen/stack-fe/app.css' layer(lds);",
        '@import url("@wwchen/stack-fe/globals.css");',
        "@import url('@wwchen/stack-fe/app.css');",
        "",
      ].join("\n"),
    );
    expect(out).toBe(
      `stack-upgrade: imports moved to the suite's packages in 1 file:\n  ${GLOBALS}`,
    );
  });

  it("leaves an @import inside a comment, across lines, as it is", async () => {
    const css = [
      "/*",
      '@import "@wwchen/stack/ui/globals.css";',
      "*/",
      '@import "@wwchen/stack/ui/app.css";',
      "",
    ].join("\n");
    const root = bare({ "package.json": onFe(), [GLOBALS]: css });
    await upgrade(root);
    expect(read(root, GLOBALS)).toBe(
      css.replace('@import "@wwchen/stack/ui/app.css";', '@import "@wwchen/stack-fe/app.css";'),
    );
  });

  it("prints a CSS @import of a stack UI path fe does not export", async () => {
    const css = '@import "@wwchen/stack/ui/lds.css";\n';
    const root = bare({ "package.json": onFe(), [GLOBALS]: css });
    const { code, out } = await upgrade(root);
    expect(code).toBe(0);
    expect(read(root, GLOBALS)).toBe(css);
    expect(out).toBe(
      `stack-upgrade: ${GLOBALS}:1: "@wwchen/stack/ui/lds.css" is not a path @wwchen/stack or @wwchen/stack-fe exports; import the stack's CSS from "@wwchen/stack-fe/globals.css" or "@wwchen/stack-fe/app.css"`,
    );
  });

  it("prints an old path the edit does not move, an unquoted url(), on every run, and leaves it", async () => {
    const css = [
      "/* Not @wwchen/stack/ui/app.css. */",
      '@import "tailwindcss";',
      "@import url(@wwchen/stack/ui/globals.css);",
      "",
    ].join("\n");
    const root = bare({ "package.json": onFe(), [GLOBALS]: css });
    const { code, out } = await upgrade(root);
    expect(code).toBe(0);
    expect(read(root, GLOBALS)).toBe(css);
    expect(out).toBe(
      `stack-upgrade: ${GLOBALS}:3: "@wwchen/stack/ui/globals.css" is a path @wwchen/stack does not export, written where the upgrade does not move it (it moves an @import of a quoted path or a url() of one); change it to "@wwchen/stack-fe/globals.css"`,
    );
    expect((await upgrade(root)).out).toBe(out);
  });

  it("prints a stylesheet with conflict markers, and leaves it", async () => {
    const css =
      '<<<<<<< ours\n@import "@wwchen/stack/ui/globals.css";\n=======\n@import "@wwchen/stack/ui/app.css";\n>>>>>>> theirs\n';
    const root = bare({ "package.json": onFe(), [GLOBALS]: css });
    const { code, out } = await upgrade(root);
    expect(code).toBe(0);
    expect(read(root, GLOBALS)).toBe(css);
    expect(out).toBe(
      `stack-upgrade: ${GLOBALS}: resolve the merge conflict, then run the upgrade again`,
    );
  });

  it("reads only tracked .css files", async () => {
    const css = '@import "@wwchen/stack/ui/globals.css";\n';
    const moved = '@import "@wwchen/stack-fe/globals.css";\n';
    const untracked = {
      "node_modules/some-dependency/a.css": css,
      ".next/static/chunks/a.css": css,
      "src/scratch.css": css,
    };
    const root = bare({ "package.json": onFe(), [GLOBALS]: css }, { untracked });
    expect((await upgrade(root)).code).toBe(0);
    expect(read(root, GLOBALS)).toBe(moved);
    for (const path of Object.keys(untracked)) expect(read(root, path), path).toBe(css);

    // Outside git: every stylesheet but those in dependencies and build output.
    const skipped = [
      "node_modules/some-dependency/a.css",
      ".next/static/chunks/a.css",
      "dist/a.css",
    ];
    const walked = bare(
      {
        "package.json": onFe(),
        [GLOBALS]: css,
        ...Object.fromEntries(skipped.map((path) => [path, css])),
      },
      { git: false },
    );
    expect((await upgrade(walked)).code).toBe(0);
    expect(read(walked, GLOBALS)).toBe(moved);
    for (const path of skipped) expect(read(walked, path), path).toBe(css);
  });

  it("changes nothing on a second run", async () => {
    const root = bare({
      "package.json": pkg("@wwchen/stack"),
      "src/a.tsx": SPECIFIERS,
      [GLOBALS]: '@import "@wwchen/stack/ui/globals.css";\n',
    });
    expect((await upgrade(root)).code).toBe(0);
    const once = snapshot(root);
    const second = await upgrade(root);
    expect(second.code).toBe(0);
    expect(second.out).toBe("stack-upgrade: nothing to change");
    expect(second.pnpm).toEqual([]);
    expect(snapshot(root)).toEqual(once);
  });

  it.each(["template-shaped", "custom-shaped"])(
    "moves the %s app to 0.12, and a second run changes nothing",
    async (fixture) => {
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
      const said = SAID[fixture] as { moved: string[]; biome: boolean };
      expect(first.out).toBe(
        [
          `stack-upgrade: package.json: added @wwchen/stack-fe ${stackVersion}`,
          "stack-upgrade: stack.files.json: recorded, for `stack sync` to write, 2 files:",
          "  .storybook/main.ts",
          `  ${DEPLOY}`,
          `stack-upgrade: imports moved to the suite's packages in ${said.moved.length} files:`,
          ...said.moved.map((path) => `  ${path}`),
          ...(said.biome
            ? [
                "stack-upgrade: biome.json: extends @wwchen/stack-fe/configs/biome.json after the core's config",
              ]
            : []),
        ].join("\n"),
      );
      expect(first.pnpm.at(-1)).toEqual(["--dir", root, "install", "--no-frozen-lockfile"]);

      const once = snapshot(root);
      const second = await upgrade(root);
      expect(second.code).toBe(0);
      expect(second.out).toBe("stack-upgrade: nothing to change");
      expect(second.pnpm).toEqual([]);
      expect(snapshot(root)).toEqual(once);
    },
  );

  it("changes nothing in an app already on 0.12", async () => {
    const root = app("already-upgraded");
    installModules(root);
    const before = snapshot(root);
    const { code, out, pnpm } = await upgrade(root);
    expect(code).toBe(0);
    expect(out).toBe("stack-upgrade: nothing to change");
    expect(pnpm).toEqual([]);
    expect(snapshot(root)).toEqual(before);
  });

  it("adds fe's Biome config after the core's in a biome.json with comments and a multi-line extends", async () => {
    const config = [
      "// The app's lint.",
      "{",
      '  "$schema": "https://biomejs.dev/schemas/2.5.15/schema.json",',
      '  "extends": [',
      '    "@wwchen/stack/configs/biome.json",',
      "  ],",
      "}",
      "",
    ].join("\n");
    const root = bare({ "package.json": onFe(), "biome.json": config });
    const { code, out } = await upgrade(root);
    expect(code).toBe(0);
    const text = read(root, "biome.json");
    expect(text).toContain("// The app's lint.\n");
    expect(ts.parseConfigFileTextToJson("biome.json", text).config).toEqual({
      $schema: "https://biomejs.dev/schemas/2.5.15/schema.json",
      extends: ["@wwchen/stack/configs/biome.json", "@wwchen/stack-fe/configs/biome.json"],
    });
    expect(out).toBe(
      "stack-upgrade: biome.json: extends @wwchen/stack-fe/configs/biome.json after the core's config",
    );
    expect((await upgrade(root)).out).toBe("stack-upgrade: nothing to change");
  });

  it("adds fe's Biome config after the core's in a commented biome.jsonc, which Biome formats, where there is no biome.json", async () => {
    const config = [
      "{",
      "  // The app's lint, with comments.",
      '  "extends": [',
      '    "@wwchen/stack/configs/biome.json"',
      "  ]",
      "}",
      "",
    ].join("\n");
    const root = bare({ "package.json": onFe(), "biome.jsonc": config });
    installModules(root);
    const { code, out } = await upgrade(root);
    expect(code).toBe(0);
    const text = read(root, "biome.jsonc");
    expect(text).toContain("// The app's lint, with comments.\n");
    expect(ts.parseConfigFileTextToJson("biome.jsonc", text).config).toEqual({
      extends: ["@wwchen/stack/configs/biome.json", "@wwchen/stack-fe/configs/biome.json"],
    });
    expect(out).toBe(
      "stack-upgrade: biome.jsonc: extends @wwchen/stack-fe/configs/biome.json after the core's config",
    );
    expect((await upgrade(root)).out).toBe("stack-upgrade: nothing to change");

    // Biome reads a biome.json first, so the upgrade edits that one.
    const both = bare({
      "package.json": onFe(),
      "biome.json": '{ "extends": ["@wwchen/stack/configs/biome.json"] }\n',
      "biome.jsonc": config,
    });
    expect((await upgrade(both)).out).toBe(
      "stack-upgrade: biome.json: extends @wwchen/stack-fe/configs/biome.json after the core's config",
    );
    expect(read(both, "biome.jsonc")).toBe(config);
  });

  it("leaves a biome.json that does not extend the core's config, or whose extends is a string", async () => {
    for (const config of [
      read(join(fixtures, "custom-shaped"), "biome.json"),
      '{ "extends": ["./biome.base.json"] }\n',
      '{ "extends": "@wwchen/stack/configs/biome.json" }\n',
    ]) {
      const root = bare({ "package.json": onFe(), "biome.json": config });
      const { code, out } = await upgrade(root);
      expect(code).toBe(0);
      expect(out).toBe("stack-upgrade: nothing to change");
      expect(read(root, "biome.json")).toBe(config);
    }
  });

  it("prints a biome.json Biome's parser cannot read", async () => {
    const config = '{ "extends": [';
    const root = bare({ "package.json": onFe(), "biome.json": config });
    const { code, out } = await upgrade(root);
    expect(code).toBe(0);
    expect(read(root, "biome.json")).toBe(config);
    expect(out).toBe(
      "stack-upgrade: biome.json:1: does not parse (']' expected.); fix it, then run the upgrade again",
    );

    const conflict = `<<<<<<< ours\n${config}\n=======\n{}\n>>>>>>> theirs\n`;
    const marked = bare({ "package.json": onFe(), "biome.json": conflict });
    expect((await upgrade(marked)).out).toBe(
      "stack-upgrade: biome.json: resolve the merge conflict, then run the upgrade again",
    );
    expect(read(marked, "biome.json")).toBe(conflict);
  });

  const deploy = read(join(fixtures, "template-shaped"), DEPLOY);
  it.each([
    ["its own installCommand", deploy.replace("--frozen-lockfile", "--frozen-lockfile --prod")],
    [
      "an extra crons key",
      deploy.replace('"framework": null,', '"framework": null,\n  "crons": [],'),
    ],
    ["text that is not JSON", "{"],
    ["conflict markers", `<<<<<<< ours\n${deploy}=======\n${deploy}>>>>>>> theirs\n`],
  ])("prints a storybook-deploy/vercel.json with %s and records none", async (_, text) => {
    const root = bare({ "package.json": onFe(), [RECORD]: RECORD_011, [DEPLOY]: text });
    const { code, out } = await upgrade(root);
    expect(code).toBe(0);
    expect(out).toBe(notOwned(DEPLOY));
    expect(Object.keys(owners(root))).not.toContain(DEPLOY);
    expect(read(root, DEPLOY)).toBe(text);
  });

  it("prints a .storybook/main.ts that does not carry the stack's mark", async () => {
    const main = [
      'import type { StorybookConfig } from "@storybook/nextjs-vite";',
      "",
      'const config: StorybookConfig = { framework: "@storybook/nextjs-vite", stories: [] };',
      "",
      "export default config;",
      "",
    ].join("\n");
    const root = bare({ "package.json": onFe(), [RECORD]: RECORD_011, ".storybook/main.ts": main });
    const { code, out } = await upgrade(root);
    expect(code).toBe(0);
    expect(out).toBe(notOwned(".storybook/main.ts"));
    expect(Object.keys(owners(root))).not.toContain(".storybook/main.ts");
    expect(read(root, ".storybook/main.ts")).toBe(main);
  });

  it("takes a 0.10 app to 0.12 in one run, and stack sync hands the UI rules to fe", async () => {
    // The 0.10 template's Biome config, UI rules, Storybook config and preview config, which the fixture leaves out: 0.11's step and this release's read them.
    const shaped = join(fixtures, "template-shaped");
    const rules = join(fixtures, "../release-0-11/template-shaped");
    const root = appFrom(join(fixtures, "../release-0-10/template-shaped"), {
      extra: {
        "biome.json": read(shaped, "biome.json"),
        ".claude/rules/stack-ui.md": read(rules, ".claude/rules/stack-ui.md"),
        ".storybook/main.ts": read(shaped, ".storybook/main.ts"),
        [DEPLOY]: read(shaped, DEPLOY),
      },
    });
    expect((await upgrade(root)).code).toBe(0);
    expect(owners(root)).toMatchObject({
      ".claude/rules/stack-ui.md": "@wwchen/stack",
      ".storybook/main.ts": "@wwchen/stack-fe",
      [DEPLOY]: "@wwchen/stack-fe",
    });
    expect(read(root, "biome.json")).toBe(read(join(repo, "template"), "biome.json"));

    stackSync(root);
    expect(owners(root)).toMatchObject({
      ".claude/rules/stack-ui.md": "@wwchen/stack-fe",
      ".storybook/main.ts": "@wwchen/stack-fe",
      [DEPLOY]: "@wwchen/stack-fe",
    });
    const fe = join(repo, "packages/fe/files");
    for (const path of [".claude/rules/stack-ui.md", ".storybook/main.ts", DEPLOY]) {
      expect(read(root, path), path).toBe(read(fe, path));
    }
  });
});
