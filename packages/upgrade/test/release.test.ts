import { readdirSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { join, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { OWN_VERSION } from "../src/context.ts";
import { FRAGMENTS } from "../src/release-0-10/env.ts";
import {
  appFrom,
  example,
  exampleCopy,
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

/** Every file under `dir`, as paths relative to it. */
const filesIn = (dir: string) =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) =>
      join(entry.parentPath, entry.name)
        .slice(dir.length + 1)
        .split(sep)
        .join("/"),
    )
    .sort();

/** The paths whose text differs between two snapshots, or that only one has. */
const changed = (before: Record<string, string>, after: Record<string, string>) =>
  [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter((path) => before[path] !== after[path])
    .sort();

/** A file's code without its comment lines. */
const code = (text: string) =>
  text
    .split("\n")
    .filter((line) => !/^\s*(\/\/|\/\*|\*|#)/.test(line))
    .join("\n");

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
      for (const path of edited) expect(read(root, path), path).toBe(read(expected, path));
      expect(pnpm.at(-1)).toEqual(["--dir", root, "install", "--no-frozen-lockfile"]);
    });
  }

  it("leaves the template-shaped app as the template renders it, but for comments", () => {
    const expected = join(fixtures, "expected", "template-shaped");
    expect(read(expected, "stack.config.ts")).toBe(read(join(repo, "template"), "stack.config.ts"));
    for (const path of filesIn(expected).filter((path) => /\.tsx?$/.test(path))) {
      expect(code(read(expected, path)), path).toBe(code(read(example, path)));
    }
  });

  it("leaves an app that typechecks", async () => {
    const root = app("template-shaped", {
      extra: { "next-env.d.ts": read(example, "next-env.d.ts") },
    });
    expect((await upgrade(root)).code).toBe(0);
    expect(typecheck(root)).toEqual([]);
  });

  it("says what it did, and lists only connectionsEnv where a file imports connections", async () => {
    const template = await upgrade(app("template-shaped"));
    expect(template.out).toBe(
      [
        `stack-upgrade: package.json: added @wwchen/stack-infra ${stackVersion}`,
        "stack-upgrade: stack.config.ts: written, composing infra(), notify(), authCommands()",
        `stack-upgrade: rewritten for @wwchen/stack ${stackVersion} in 5 files:`,
        "  src/app/(auth)/actions.ts",
        "  src/app/(auth)/sign-in/page.tsx",
        "  src/app/api/health/route.ts",
        "  src/lib/env.ts",
        "  vitest.config.ts",
        "stack-upgrade: pnpm-workspace.yaml: minimumReleaseAgeExclude now lists @wwchen/stack-infra, @wwchen/stack-upgrade",
      ].join("\n"),
    );
    expect(read(join(fixtures, "expected", "custom-shaped"), "src/lib/env.ts")).toContain(
      "fragments: [coreEnv, dbEnv, connectionsEnv, authEnv, notifyEnv]",
    );
  });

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

  it("prints a to-do where the app depends on auth and has no src/lib/auth.ts", async () => {
    const root = app("custom-shaped");
    rmSync(join(root, "src/lib/auth.ts"));
    const { code: exit, out } = await upgrade(root);
    expect(exit).toBe(0);
    expect(out).toContain(
      "stack-upgrade: stack.config.ts: the app depends on @wwchen/stack-auth and has no src/lib/auth.ts; add authCommands(",
    );
    expect(read(root, "stack.config.ts")).not.toContain("authCommands");
  });
});

describe("what it leaves for a person", () => {
  const report = `import { apiHandler } from "@wwchen/stack/next";
import { auth } from "../../../lib/auth.ts";

const options = { auth, label: "GET /api/report" };

export const GET = apiHandler(options, async () => Response.json({ ok: true }));
`;

  it("prints an apiHandler call built from a variable, with file and line, and leaves it", async () => {
    const root = app("already-upgraded", { extra: { "src/app/api/report/route.ts": report } });
    const todoFile = join(tempDir(), "todo.txt");
    const { code: exit, out } = await upgrade(root, {
      env: { STACK_UPGRADE_TODO_FILE: todoFile },
    });
    expect(exit).toBe(0);
    expect(read(root, "src/app/api/report/route.ts")).toBe(report);
    const line =
      "src/app/api/report/route.ts:6: apiHandler's options are not an object literal the upgrade can read; pass gate: <auth>.gate({ admin }) in place of auth and admin";
    expect(out).toBe(`stack-upgrade: ${line}`);
    // The copier-update workflow lists the same lines in the upgrade PR.
    expect(readFileSync(todoFile, "utf8")).toBe(`${line}\n`);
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
      "stack-upgrade: src/lib/env.ts:3: stackEnvSchema is in a shape the upgrade does not rewrite; move it onto defineEnv({ fragments: [coreEnv, dbEnv, connectionsEnv, authEnv, notifyEnv], schema: { …the app's own } }) by hand",
    );
  });

  it("moves a bare stackEnv() onto defineEnv with no fields of its own", async () => {
    const env = `import { stackEnv } from "@wwchen/stack/env";

export const env = stackEnv();
`;
    const root = app("already-upgraded", { extra: { "src/lib/env.ts": env } });
    expect((await upgrade(root)).code).toBe(0);
    expect(
      read(root, "src/lib/env.ts"),
    ).toBe(`import { connectionsEnv } from "@wwchen/stack/connections/env";
import { dbEnv } from "@wwchen/stack/db/env";
import { coreEnv, defineEnv } from "@wwchen/stack/env";
import { authEnv } from "@wwchen/stack-auth/env";
import { notifyEnv } from "@wwchen/stack-notify";

export const env = defineEnv({ fragments: [coreEnv, dbEnv, connectionsEnv, authEnv, notifyEnv] });
`);
  });

  it("lists a file with conflict markers and edits nothing in it", async () => {
    const actions = read(join(fixtures, "template-shaped"), "src/app/(auth)/actions.ts");
    const conflicted = actions.replace(
      /^(import \{ safeNext \}.*)$/m,
      '<<<<<<< ours\n$1\n=======\nimport { safeNext } from "@wwchen/stack/http";\n>>>>>>> theirs',
    );
    expect(conflicted).not.toBe(actions);
    const root = app("template-shaped", { extra: { "src/app/(auth)/actions.ts": conflicted } });
    const { code: exit, out } = await upgrade(root);
    expect(exit).toBe(0);
    expect(read(root, "src/app/(auth)/actions.ts")).toBe(conflicted);
    expect(out).toContain(
      "stack-upgrade: src/app/(auth)/actions.ts: resolve the merge conflict, then run the upgrade again",
    );
    // The other files are still moved.
    expect(read(root, "src/lib/env.ts")).toContain(
      "fragments: [coreEnv, dbEnv, authEnv, notifyEnv]",
    );
  });

  it("prints an app field that a fragment also defines, with its file and line", async () => {
    const root = app("custom-shaped");
    const { code: exit, out } = await upgrade(root);
    expect(exit).toBe(0);
    expect(out).toContain(
      "stack-upgrade: src/lib/env.ts:13: EMAIL_FROM is also defined by notifyEnv; keep one",
    );
    expect(read(root, "src/lib/env.ts").split("\n")[12]).toBe("    EMAIL_FROM: z.string().min(3),");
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

  it("names each fragment where the app imports it, with the variables it defines", async () => {
    const require = createRequire(join(example, "package.json"));
    for (const fragment of Object.values(FRAGMENTS)) {
      const module = await import(pathToFileURL(require.resolve(fragment.from)).href);
      const defined = module[fragment.name] as { schema: Record<string, unknown> };
      expect(Object.keys(defined.schema).sort(), fragment.name).toEqual([...fragment.vars].sort());
    }
  });
});
