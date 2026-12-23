import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  appFrom,
  installModules,
  read,
  repo,
  runBiome,
  snapshot,
  stackVersion,
  typecheck,
  upgrade,
} from "./helpers/app.ts";

const fixtures = fileURLToPath(new URL("./fixtures/suite/", import.meta.url));
const app = (fixture: string, opts: Parameters<typeof appFrom>[1] = {}) =>
  appFrom(join(fixtures, fixture), opts);
const fixtureFile = (fixture: string, path: string) => read(join(fixtures, fixture), path);

/** The template's `pnpm-workspace.yaml`, as a new app gets it. */
const templateWorkspace = read(
  join(repo, "template"),
  "{% if stack_version != 'workspace:*' %}pnpm-workspace.yaml{% endif %}",
);

/** The template's files that import an old path, and what each such specifier becomes. */
const templateImports: [path: string, moves: [from: string, to: string][]][] = [
  [
    "src/app/(auth)/sign-in/page.tsx",
    [
      ['"@wwchen/stack/auth"', '"@wwchen/stack/http"'],
      ['"@wwchen/stack/ui"', '"@wwchen/stack-fe"'],
    ],
  ],
  ["tests/unit/proxy.test.ts", [['"@wwchen/stack/auth/proxy"', '"@wwchen/stack-auth/proxy"']]],
];
/** The template's files that auth owns, which `stack sync` writes whole: recorded for it, and left as they are. */
const ownedByAuth = ["src/app/(auth)/actions.ts", "src/proxy.ts"];

describe("the suite move: an app with the template's shape", () => {
  it("adds the packages and moves every import", async () => {
    const root = app("template-shaped");
    const before = snapshot(root);
    const { code, out, err, pnpm } = await upgrade(root);
    expect(err).toBe("");
    expect(code).toBe(0);

    const pkg = JSON.parse(read(root, "package.json"));
    const original = JSON.parse(before["package.json"] as string);
    const added = [
      "@wwchen/stack-auth",
      "@wwchen/stack-db",
      "@wwchen/stack-fe",
      "@wwchen/stack-infra",
      "@wwchen/stack-notify",
    ];
    for (const name of added) expect(pkg.dependencies[name], name).toBe(stackVersion);
    // Sorted in among the dependencies; every other key keeps its place.
    expect(Object.keys(pkg.dependencies)).toEqual(
      [...Object.keys(original.dependencies), ...added].sort(),
    );
    expect(Object.keys(pkg)).toEqual(Object.keys(original));
    expect(read(root, "package.json")).toBe(`${JSON.stringify(pkg, null, 2)}\n`);
    expect(pnpm).toEqual([["--dir", root, "install", "--no-frozen-lockfile"]]);

    // The schema, database, env, auth and mail files read exactly as an app already on the packages.
    for (const path of [
      "src/db/schema.ts",
      "src/lib/auth.ts",
      "src/lib/db.ts",
      "src/lib/env.ts",
      "src/lib/mail.ts",
    ]) {
      expect(read(root, path), path).toBe(fixtureFile("already-migrated", path));
    }
    for (const [path, moves] of templateImports) {
      const moved = moves.reduce(
        (text, [from, to]) => text.replace(from, to),
        before[path] as string,
      );
      expect(read(root, path), path).toBe(moved);
    }
    for (const path of [...ownedByAuth, "tsconfig.json"]) {
      expect(read(root, path), path).toBe(before[path]);
    }
    expect(JSON.parse(read(root, "stack.files.json")).files).toEqual(
      Object.fromEntries(ownedByAuth.map((path) => [path, "@wwchen/stack-auth"])),
    );

    expect(out).toContain(
      `package.json: added ${added.map((name) => `${name} ${stackVersion}`).join(", ")}`,
    );
    expect(out).toContain("imports moved to the suite's packages in 7 files");
    expect(out).not.toContain("by hand");
  });

  it("typechecks once upgraded", async () => {
    const root = app("template-shaped");
    expect((await upgrade(root)).code).toBe(0);
    expect(typecheck(root)).toEqual([]);
  });

  it("changes nothing on a second run, and installs nothing", async () => {
    const root = app("template-shaped");
    await upgrade(root);
    const once = snapshot(root);
    const second = await upgrade(root);
    expect(second.code).toBe(0);
    expect(snapshot(root)).toEqual(once);
    expect(second.pnpm).toEqual([]);
    expect(second.out).toBe("stack-upgrade: nothing to change");
  });

  it("walks the tree outside git, skipping node_modules", async () => {
    const dependency = 'export { proxyMatcher } from "@wwchen/stack/auth/proxy";\n';
    const root = app("template-shaped", {
      git: false,
      extra: { "node_modules/some-dependency/index.ts": dependency },
    });
    expect((await upgrade(root)).code).toBe(0);
    expect(read(root, "tests/unit/proxy.test.ts")).toContain('"@wwchen/stack-auth/proxy"');
    expect(read(root, "node_modules/some-dependency/index.ts")).toBe(dependency);
  });

  it("rewrites only files git tracks", async () => {
    const scratch = 'export { proxyMatcher } from "@wwchen/stack/auth/proxy";\n';
    const root = app("template-shaped", { untracked: { "src/scratch.ts": scratch } });
    expect((await upgrade(root)).code).toBe(0);
    expect(read(root, "src/scratch.ts")).toBe(scratch);
  });

  it("formats the files it wrote with the app's Biome, so the app's lint passes", async () => {
    const sink = [
      'import { countSinkLines, waitForMagicLink } from "@wwchen/stack/mail";',
      'import { Banner } from "@wwchen/stack/ui";',
      "",
      "export const sink = { Banner, countSinkLines, waitForMagicLink };",
      "",
    ].join("\n");
    const root = app("template-shaped", {
      extra: {
        "biome.json": read(example(), "biome.json"),
        "src/lib/sink.ts": sink,
      },
    });
    installModules(root);
    const before = snapshot(root);
    const { code, pnpm } = await upgrade(root);
    expect(code).toBe(0);

    const after = snapshot(root);
    const written = Object.keys(after).filter((path) => after[path] !== before[path]);
    const sources = written.filter((path) => /\.tsx?$/.test(path));
    expect(sources).toContain("src/lib/sink.ts");
    expect(sources).toContain("stack.config.ts");
    // Each file goes through the app's Biome on stdin before anything is written, then the install.
    expect(pnpm).toEqual([
      ...sources
        .sort()
        .map((path) => [
          "--dir",
          root,
          "exec",
          "biome",
          "check",
          "--write",
          "--linter-enabled=false",
          `--stdin-file-path=${path}`,
        ]),
      ["--dir", root, "install", "--no-frozen-lockfile"],
    ]);
    expect(read(root, "src/lib/sink.ts")).toBe(
      [
        'import { waitForMagicLink } from "@wwchen/stack-auth";',
        'import { Banner } from "@wwchen/stack-fe";',
        'import { countSinkLines } from "@wwchen/stack-notify";',
        "",
        "export const sink = { Banner, countSinkLines, waitForMagicLink };",
        "",
      ].join("\n"),
    );
    // The sign-in page's import of safeNext sorts before fe's.
    expect(read(root, "src/app/(auth)/sign-in/page.tsx")).toMatch(
      /^import \{ safeNext \} from "@wwchen\/stack\/http";\nimport \{ Banner, Button, TextField \} from "@wwchen\/stack-fe";\n/,
    );
    const ci = runBiome(root, ["ci", "--colors=off", ...written]);
    expect(`${ci.stdout}${ci.stderr}`).not.toMatch(/organizeImports|format|error/i);
    expect(ci.code).toBe(0);
  });

  it("adds the packages as workspace:* where the app takes the stack from its workspace", async () => {
    const pkg = JSON.parse(fixtureFile("template-shaped", "package.json"));
    pkg.dependencies["@wwchen/stack"] = "workspace:*";
    const root = app("template-shaped", {
      extra: { "package.json": `${JSON.stringify(pkg, null, 2)}\n` },
    });
    const { out } = await upgrade(root);
    const migrated = JSON.parse(read(root, "package.json"));
    const added = [
      "@wwchen/stack-auth",
      "@wwchen/stack-db",
      "@wwchen/stack-fe",
      "@wwchen/stack-infra",
      "@wwchen/stack-notify",
    ];
    for (const name of added) expect(migrated.dependencies[name], name).toBe("workspace:*");
    expect(out).toContain(
      `package.json: added ${added.map((name) => `${name} workspace:*`).join(", ")}`,
    );
  });

  it("reports pnpm install's failure", async () => {
    const root = app("template-shaped");
    const { code, err } = await upgrade(root, { pnpmCode: 7 });
    expect(code).toBe(7);
    expect(err).toContain("pnpm install");
  });
});

describe("the suite move: an app with its own shape", () => {
  it("moves the imports of the schema and auth, adds 0.14's table and 0.17's config under the app's names, and prints nothing to add by hand", async () => {
    const root = app("custom-shaped");
    const before = snapshot(root);
    const { code, out } = await upgrade(root);
    expect(code).toBe(0);

    expect(read(root, "src/db/schema.ts")).toBe(
      (before["src/db/schema.ts"] as string)
        .replace('"@wwchen/stack/auth/better-auth"', '"@wwchen/stack-auth/better-auth"')
        .replace("account, verification }", "account, verification, assumeEvent }"),
    );
    expect(read(root, "src/lib/auth.ts")).toBe(
      (before["src/lib/auth.ts"] as string)
        .replace('"@wwchen/stack/auth"', '"@wwchen/stack-auth"')
        .replace('"@wwchen/stack/auth/better-auth"', '"@wwchen/stack-auth/better-auth"')
        .replace(
          'import { account, session, user, verification } from "../db/schema.ts";',
          'import { account, assumeEvent, session, user, verification } from "../db/schema.ts";\nimport { authConfig } from "../stack/settings.ts";',
        )
        .replace("account, verification },", "account, verification, assumeEvent },")
        .replace(
          "  }),\n});",
          "  }),\n  // `stack.config.ts`'s settings for sign-in, which `stack sync` writes to `../stack/settings.ts`: the sign-in page's address, the pages anyone may see, and who may view the app as a user, impersonate someone and sign in without mail.\n  config: authConfig,\n});",
        ),
    );
    expect(out).not.toContain("by hand");
  });

  it("moves type-only, re-exported and dynamic imports, and splits waitForMagicLink out of mail", async () => {
    const root = app("custom-shaped");
    await upgrade(root);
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
          'export { safeNext } from "@wwchen/stack/http";',
        )
        .replace('import("@wwchen/stack/auth/proxy")', 'import("@wwchen/stack-auth/proxy")'),
    );
  });

  it("never rewrites a comment or a string that names an old path, and points out a string that is exactly one", async () => {
    const root = app("custom-shaped");
    const { out } = await upgrade(root);
    const migrated = read(root, "tests/e2e/sign-in.ts");
    expect(migrated).toContain(
      "// Sign-in once came from @wwchen/stack/auth; this comment keeps naming it.",
    );
    expect(migrated).toContain('"Moved out of @wwchen/stack/auth into its own package."');
    expect(migrated).toContain('export const mocked = "@wwchen/stack/mail";');
    expect(out).toContain(
      'tests/e2e/sign-in.ts:12: a string names "@wwchen/stack/mail" outside an import, a path @wwchen/stack does not export; if it names the module, change it to "@wwchen/stack-notify"',
    );
    // Line 12 once the mail import is split in two; the sentence that only mentions a path is not pointed out.
    expect(out.match(/a string names/g)).toHaveLength(1);
  });

  it("typechecks once upgraded", async () => {
    const root = app("custom-shaped");
    expect((await upgrade(root)).code).toBe(0);
    expect(typecheck(root)).toEqual([]);
  });

  it("changes nothing on a second run", async () => {
    const root = app("custom-shaped");
    const first = await upgrade(root);
    const once = snapshot(root);
    const second = await upgrade(root);
    expect(snapshot(root)).toEqual(once);
    expect(second.pnpm).toEqual([]);
    // The string that names an old path is pointed out on every run while it is there: no old path resolves.
    const line = (out: string) => out.split("\n").filter((l) => l.includes("a string names"));
    expect(line(first.out)).toHaveLength(1);
    expect(second.out).toBe(line(first.out)[0]);
  });
});

describe("the suite move: pnpm's release-age hold", () => {
  const WS = "pnpm-workspace.yaml";
  const install = (root: string) => ["--dir", root, "install", "--no-frozen-lockfile"];
  const PATTERN = '  - "@wwchen/*"\n';
  /** The stack's packages by name, as the 0.10 template's list named them. */
  const byName = [
    "@wwchen/stack",
    "@wwchen/stack-auth",
    "@wwchen/stack-infra",
    "@wwchen/stack-notify",
    "@wwchen/stack-upgrade",
  ];
  /** The file the 0.10 template wrote: the packages by name, and its comment saying so. */
  const release010 = templateWorkspace
    .replace("exempt by pattern from", "exempt by name from")
    .replace("is among them, for an app", "is listed so the list names the whole suite, for an app")
    .replace(PATTERN, byName.map((name) => `  - "${name}"\n`).join(""));
  /** The file an app made before the suite had more than one package. */
  const beforeSuite = templateWorkspace.replace(PATTERN, '  - "@wwchen/stack"\n');
  const said = (names: string[]) =>
    `stack-upgrade: pnpm-workspace.yaml: minimumReleaseAgeExclude exempts every package of the stack by pattern, "@wwchen/*"${names.length > 0 ? `, in place of ${names.join(", ")}` : ""}`;

  it("exempts the stack's packages by the pattern in place of their names, and the list ends as the template renders it", async () => {
    for (const [before, names] of [
      [release010, byName],
      [beforeSuite, ["@wwchen/stack"]],
    ] as const) {
      expect(before).not.toBe(templateWorkspace);
      const root = app("template-shaped", { extra: { [WS]: before } });
      const { code, out, pnpm } = await upgrade(root);
      expect(code).toBe(0);
      expect(read(root, WS)).toBe(templateWorkspace);
      expect(out).toContain(said([...names]));
      expect(pnpm).toEqual([install(root)]);
    }
  });

  it("exempts the packages an app already depends on, and installs though package.json is unchanged", async () => {
    const root = app("already-migrated", { extra: { [WS]: beforeSuite } });
    const pkg = read(root, "package.json");
    const { code, out, pnpm } = await upgrade(root);
    expect(code).toBe(0);
    expect(read(root, WS)).toBe(templateWorkspace);
    expect(read(root, "package.json")).toBe(pkg);
    expect(out).toBe(said(["@wwchen/stack"]));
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
      "- '@wwchen/stack-auth'",
      "",
      "allowBuilds:",
      "  esbuild: true",
      "",
    ].join("\n");
    const root = app("already-migrated", { extra: { [WS]: before } });
    expect((await upgrade(root)).code).toBe(0);
    expect(read(root, WS)).toBe(
      before.replace(
        "- '@wwchen/stack' # pinned exactly\n- '@wwchen/stack-auth'\n",
        "- '@wwchen/*' # pinned exactly\n",
      ),
    );
  });

  it("replaces the names in a flow list, or appends the pattern to one", async () => {
    for (const [before, after] of [
      ['["@lew-ds/*", "@wwchen/stack", "@wwchen/stack-auth"]', '["@lew-ds/*", "@wwchen/*"]'],
      ['["@lew-ds/*"]', '["@lew-ds/*", "@wwchen/*"]'],
    ]) {
      const root = app("already-migrated", {
        extra: { [WS]: `minimumReleaseAgeExclude: ${before}\n` },
      });
      expect((await upgrade(root)).code).toBe(0);
      expect(read(root, WS)).toBe(`minimumReleaseAgeExclude: ${after}\n`);
    }
  });

  it("adds the key, with the pattern, where minimumReleaseAge is set and nothing is exempt", async () => {
    const before = "minimumReleaseAge: 1440\nallowBuilds:\n  esbuild: true\n";
    const root = app("template-shaped", { extra: { [WS]: before } });
    const { code, out } = await upgrade(root);
    expect(code).toBe(0);
    expect(read(root, WS)).toBe(
      [
        "minimumReleaseAge: 1440",
        "minimumReleaseAgeExclude:",
        '  - "@wwchen/*"',
        "allowBuilds:",
        "  esbuild: true",
        "",
      ].join("\n"),
    );
    expect(out).toContain(said([]));
  });

  it("changes nothing where the pattern already exempts the stack's packages", async () => {
    for (const text of [templateWorkspace, 'minimumReleaseAgeExclude:\n  - "@wwchen/*"\n']) {
      const root = app("already-migrated", { extra: { [WS]: text } });
      const { code, out, pnpm } = await upgrade(root);
      expect(code).toBe(0);
      expect(out).toBe("stack-upgrade: nothing to change");
      expect(read(root, WS)).toBe(text);
      expect(pnpm).toEqual([]);
    }
  });

  it("changes nothing where neither key is set, where the hold is off, or where there is no file", async () => {
    for (const text of ["allowBuilds:\n  esbuild: true\n", "minimumReleaseAge: 0\n"]) {
      const root = app("already-migrated", { extra: { [WS]: text } });
      expect((await upgrade(root)).out).toBe("stack-upgrade: nothing to change");
      expect(read(root, WS)).toBe(text);
    }
    const root = app("already-migrated");
    expect((await upgrade(root)).out).toBe("stack-upgrade: nothing to change");
    expect(existsSync(join(root, WS))).toBe(false);
  });

  it("says what to add where the key is not a list it can read", async () => {
    const text = 'minimumReleaseAgeExclude: "@wwchen/stack"\n';
    const root = app("already-migrated", { extra: { [WS]: text } });
    const { code, out, pnpm } = await upgrade(root);
    expect(code).toBe(0);
    expect(read(root, WS)).toBe(text);
    expect(pnpm).toEqual([]);
    expect(out).toBe(
      [
        "stack-upgrade: pnpm-workspace.yaml's minimumReleaseAgeExclude is not a list the upgrade can read; add this to it by hand, or the app's release-age hold, where it sets one, holds back a release of the stack's packages:",
        '  - "@wwchen/*"',
      ].join("\n"),
    );
  });
});

describe("the suite move: imports from @wwchen/stack/mail", () => {
  const mailFile = (text: string) => app("already-migrated", { extra: { "src/x.ts": text } });

  it("moves an import of waitForMagicLink alone to @wwchen/stack-auth", async () => {
    const root = mailFile('import { waitForMagicLink as wait } from "@wwchen/stack/mail";\n');
    await upgrade(root);
    expect(read(root, "src/x.ts")).toBe(
      'import { waitForMagicLink as wait } from "@wwchen/stack-auth";\n',
    );
  });

  it("splits a type-only re-export, keeping its quotes", async () => {
    const root = mailFile("export type { Mailer, waitForMagicLink } from '@wwchen/stack/mail';\n");
    await upgrade(root);
    expect(read(root, "src/x.ts")).toBe(
      "export type { waitForMagicLink } from '@wwchen/stack-auth';\nexport type { Mailer } from '@wwchen/stack-notify';\n",
    );
  });

  it("re-exports everything mail did from the two packages", async () => {
    const root = mailFile('export * from "@wwchen/stack/mail";\n');
    await upgrade(root);
    expect(read(root, "src/x.ts")).toBe(
      'export { waitForMagicLink } from "@wwchen/stack-auth";\nexport * from "@wwchen/stack-notify";\n',
    );
  });

  it("leaves a whole-module import that uses waitForMagicLink, and says what to change", async () => {
    const text =
      'import * as mail from "@wwchen/stack/mail";\n\nexport const wait = mail.waitForMagicLink;\n';
    const root = mailFile(text);
    const { out } = await upgrade(root);
    expect(read(root, "src/x.ts")).toBe(text);
    expect(out).toContain(
      'src/x.ts:1: "@wwchen/stack/mail" is imported whole and the file uses waitForMagicLink; left as is. Import waitForMagicLink from "@wwchen/stack-auth" and the rest from "@wwchen/stack-notify".',
    );
  });

  it("moves a whole-module import that does not use waitForMagicLink", async () => {
    const root = mailFile(
      'const mail = await import("@wwchen/stack/mail");\nexport const m = mail;\n',
    );
    await upgrade(root);
    expect(read(root, "src/x.ts")).toContain('import("@wwchen/stack-notify")');
  });
});

describe("the suite move: module mocks in tests", () => {
  const testFile = (text: string) =>
    app("already-migrated", { extra: { "tests/unit/x.test.ts": text } });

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
    const { out } = await upgrade(root);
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
    const { out } = await upgrade(root);
    expect(read(root, "tests/unit/x.test.ts")).toBe(text);
    expect(out).toContain(
      'tests/unit/x.test.ts:3: "@wwchen/stack/mail" is imported whole and the file uses waitForMagicLink; left as is.',
    );
  });
});

describe("the suite move: a string that names an old path", () => {
  it("points it out on every run, in a file no edit touches, where it builds an import", async () => {
    const text = 'const MOD = "@wwchen/stack/auth";\nexport const load = () => import(MOD);\n';
    const root = app("already-migrated", { extra: { "src/load.ts": text } });
    const line =
      'stack-upgrade: src/load.ts:1: a string names "@wwchen/stack/auth" outside an import, a path @wwchen/stack does not export; if it names the module, change it to "@wwchen/stack-auth"';
    expect((await upgrade(root)).out).toBe(line);
    expect((await upgrade(root)).out).toBe(line);
    expect(read(root, "src/load.ts")).toBe(text);
  });
});

describe("the suite move: strings that are not paths", () => {
  it("says nothing about a string that names a property every object has", async () => {
    const root = app("already-migrated", {
      extra: {
        "src/names.ts":
          'export const names = ["constructor", "toString", "valueOf", "hasOwnProperty", "__proto__"];\n',
      },
    });
    expect((await upgrade(root)).out).toBe("stack-upgrade: nothing to change");
    expect((await upgrade(root)).out).toBe("stack-upgrade: nothing to change");
  });
});

describe("the suite move: an app already on the packages", () => {
  it("changes nothing and installs nothing", async () => {
    const root = app("already-migrated");
    const before = snapshot(root);
    const { code, out, pnpm } = await upgrade(root);
    expect(code).toBe(0);
    expect(snapshot(root)).toEqual(before);
    expect(pnpm).toEqual([]);
    expect(out).toBe("stack-upgrade: nothing to change");
  });
});

function example(): string {
  return join(repo, "examples", "basic");
}
