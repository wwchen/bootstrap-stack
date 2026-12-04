import { describe, expect, it } from "vitest";
import { appFrom, read, snapshot, stackVersion, tempDir, upgrade } from "./helpers/app.ts";

/** An app of only `files`, on 0.11 unless its package.json says otherwise. */
const bare = (files: Record<string, string>, opts: Parameters<typeof appFrom>[1] = {}) =>
  appFrom(tempDir(), { ...opts, extra: files });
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
});
