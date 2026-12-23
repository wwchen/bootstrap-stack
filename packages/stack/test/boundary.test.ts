import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { builtinPackage } from "../src/cli/builtin.ts";

// The core knows no other package: packages depend on it, never the reverse.

const root = fileURLToPath(new URL("..", import.meta.url));
const src = join(root, "src");
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as Record<
  string,
  Record<string, string> | undefined
>;

const SECTIONS = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"];

/** Every specifier a file imports or re-exports: `import … from`, `import "…"`, `export … from`, and `import("…")`. */
function specifiers(text: string): string[] {
  const found: string[] = [];
  for (const pattern of [
    /\b(?:import|export)\s[^;]*?\bfrom\s*["']([^"']+)["']/g,
    /\bimport\s*["']([^"']+)["']/g,
    /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g,
  ]) {
    for (const match of text.matchAll(pattern)) found.push(match[1] as string);
  }
  return found;
}

/** A source file's path under src/, with `/` separators. */
const underSrc = (file: string) => relative(src, file).split(sep).join("/");

/** Every file under `dir`, at any depth. */
const textFiles = (dir: string): string[] =>
  readdirSync(dir, { recursive: true, encoding: "utf8" })
    .map((f) => join(dir, f))
    .filter((file) => statSync(file).isFile());

const sourceFiles = (): string[] =>
  readdirSync(src, { recursive: true, encoding: "utf8" })
    .filter((f) => /\.tsx?$/.test(f))
    .map((f) => join(src, f));

describe("the core's boundary", () => {
  it("declares no @wwchen/stack-* package in any dependency section", () => {
    for (const section of SECTIONS) {
      const names = Object.keys(pkg[section] ?? {});
      expect(
        names.filter((name) => name.startsWith("@wwchen/stack-")),
        section,
      ).toEqual([]);
    }
  });

  it("imports no @wwchen/stack-*, better-auth or resend in src/", () => {
    const forbidden = /^(?:@wwchen\/stack-|better-auth(?:\/|$)|resend(?:\/|$))/;
    const hits = sourceFiles().flatMap((file) =>
      specifiers(readFileSync(file, "utf8"))
        .filter((s) => forbidden.test(s))
        .map((s) => `${relative(root, file)}: ${s}`),
    );
    expect(hits).toEqual([]);
  });

  // Auth's and mail's variables are named by their packages; the core's sources, agent blocks and shared configs name none of them.
  it("names no other package's variables in src/, blocks/ or configs/", () => {
    const names =
      /BETTER_AUTH_SECRET|GOOGLE_CLIENT_|RESEND_API_KEY|EMAIL_FROM|MAGIC_LINK_SINK_PATH/g;
    const hits = ["src", "blocks", "configs"].flatMap((dir) =>
      readdirSync(join(root, dir), { recursive: true, encoding: "utf8" })
        .map((f) => join(root, dir, f))
        .filter((file) => statSync(file).isFile())
        .flatMap((file) =>
          [...readFileSync(file, "utf8").matchAll(names)].map(
            ([name]) => `${relative(root, file)}: ${name}`,
          ),
        ),
    );
    expect(hits).toEqual([]);
  });

  // Every package's `stack.config.ts` entry imports the core's root for its shared names, and every `stack` command loads those entries: the root loads the contracts, whose one static import is a type, and the core's settings, which load the contracts alone.
  it("keeps @wwchen/stack's root light", () => {
    const entry = readFileSync(join(src, "index.ts"), "utf8");
    const runtime = entry.match(/^export (?!type\b)[\s\S]*?from "([^"]+)";$/gm) ?? [];
    expect(runtime.map((line) => line.replace(/^[\s\S]*from "([^"]+)";$/, "$1"))).toEqual([
      "./stack/contracts.ts",
      "./stack/core-settings.ts",
    ]);
    expect(entry.match(/^import\b/gm)).toBeNull();
    const settings = readFileSync(join(src, "stack", "core-settings.ts"), "utf8");
    expect(specifiers(settings)).toEqual(["./contracts.ts"]);
  });

  // `@wwchen/stack/vercel` is for packages' `stack` commands: it loads nothing but Node's own modules and the contracts, whose one static import is a type.
  it("keeps @wwchen/stack/vercel light", () => {
    const entry = join(src, "vercel", "index.ts");
    const specs = specifiers(readFileSync(entry, "utf8"));
    expect(specs.filter((s) => !s.startsWith("node:"))).toEqual(["../stack/contracts.ts"]);
    const contracts = readFileSync(join(src, "stack", "contracts.ts"), "utf8");
    expect(contracts.match(/^import\b.*$/gm)).toEqual(['import type { z } from "zod";']);
  });

  // The database is `@wwchen/stack-db`'s: the core loads no driver, migration tool, PGlite or drizzle-orm.
  it("imports no pg, drizzle-kit or @electric-sql/* in src/", () => {
    const database = /^(?:pg|drizzle-kit|@electric-sql\/[^/]+)(?:\/|$)/;
    const hits = sourceFiles().flatMap((file) =>
      specifiers(readFileSync(file, "utf8"))
        .filter((s) => database.test(s))
        .map((s) => `${underSrc(file)}: ${s}`),
    );
    expect(hits).toEqual([]);
  });

  // Connected accounts are `@wwchen/stack-connections`': the core declares, exports, imports and names nothing of them.
  const CONNECTIONS =
    /TOKEN_ENCRYPTION_KEY|connectionTable|createConnections|@wwchen\/stack-connections/;

  it("declares no drizzle-orm and no connections export", () => {
    for (const section of [
      "dependencies",
      "devDependencies",
      "peerDependencies",
      "peerDependenciesMeta",
    ] as const)
      expect(
        Object.keys(pkg[section] ?? {}).filter(
          (name) => name.startsWith("drizzle-") || name === "@electric-sql/pglite",
        ),
        section,
      ).toEqual([]);
    expect(Object.keys(pkg.exports ?? {}).filter((key) => key.startsWith("./connections"))).toEqual(
      [],
    );
  });

  it("names nothing of connected accounts in src/", () => {
    for (const file of sourceFiles()) {
      const text = readFileSync(file, "utf8");
      expect(text, underSrc(file)).not.toMatch(CONNECTIONS);
      expect(
        specifiers(text).filter((s) => /^drizzle-orm(?:\/|$)/.test(s)),
        underSrc(file),
      ).toEqual([]);
    }
  });

  it("names nothing of connected accounts in blocks/, files/, configs/ or README.md", () => {
    const hits = [
      ...["blocks", "files", "configs"].flatMap((dir) => textFiles(join(root, dir))),
      join(root, "README.md"),
    ]
      .filter((file) => {
        const text = readFileSync(file, "utf8");
        return CONNECTIONS.test(text) || /[Cc]onnected-account/.test(text);
      })
      .map((file) => relative(root, file).split(sep).join("/"));
    expect(hits).toEqual([]);
  });

  // Every text the core ships (sources, blocks, configs, owned files) names no database variable and no database tooling.
  it("names no DATABASE_URL in src/, blocks/, configs/ or files/", () => {
    const hits = ["src", "blocks", "configs", "files"].flatMap((dir) =>
      readdirSync(join(root, dir), { recursive: true, encoding: "utf8" })
        .map((f) => join(root, dir, f))
        .filter((file) => statSync(file).isFile())
        .filter((file) => readFileSync(file, "utf8").includes("DATABASE_URL"))
        .map((file) => relative(root, file)),
    );
    expect(hits).toEqual([]);
  });

  it("carries no PGlite, Neon, migration or .local-db text in its blocks", () => {
    const database = /pglite|neon|migration|\.local-db/i;
    const hits = readdirSync(join(root, "blocks")).flatMap((file) =>
      readFileSync(join(root, "blocks", file), "utf8")
        .split("\n")
        .filter((line) => database.test(line))
        .map((line) => `${file}: ${line}`),
    );
    expect(hits).toEqual([]);
  });

  // The UI is `@wwchen/stack-fe`'s: the core declares no UI package, peer or export, and imports no UI module.
  const UI =
    /^(?:@lew-ds\/|storybook$|storybook\/|@storybook\/|tailwindcss$|@tailwindcss\/|react$|react\/|react-dom$|react-dom\/|@types\/react|@wwchen\/stack-fe)/;

  it("declares no UI dependency, peer or export", () => {
    for (const section of [
      "dependencies",
      "devDependencies",
      "peerDependencies",
      "peerDependenciesMeta",
    ])
      expect(
        Object.keys(pkg[section] ?? {}).filter((name) => UI.test(name)),
        section,
      ).toEqual([]);
    expect(
      Object.keys(pkg.exports ?? {}).filter((key) => /^\.\/(?:ui|storybook)\b/.test(key)),
    ).toEqual([]);
  });

  it("imports no UI module in src/", () => {
    const hits = sourceFiles().flatMap((file) =>
      specifiers(readFileSync(file, "utf8"))
        .filter((s) => UI.test(s))
        .map((s) => `${underSrc(file)}: ${s}`),
    );
    expect(hits).toEqual([]);
  });

  it("names no LDS, Tailwind or Storybook in blocks/, files/ or configs/", () => {
    const ui = /\b(?:lds|lew-ds|tailwind(?:css)?|storybook)\b/i;
    const hits = ["blocks", "files", "configs"].flatMap((dir) =>
      readdirSync(join(root, dir), { recursive: true, encoding: "utf8" })
        .map((f) => join(root, dir, f))
        .filter((file) => statSync(file).isFile())
        .filter((file) => ui.test(readFileSync(file, "utf8")))
        .map((file) => relative(root, file)),
    );
    expect(hits).toEqual([]);
    expect(ui.test("holds")).toBe(false);
  });

  it("exports nothing named ./db or ./db/*", () => {
    const names = Object.keys(pkg.exports ?? {});
    expect(names.filter((name) => name === "./db" || name.startsWith("./db/"))).toEqual([]);
  });

  it("gives, as the built-in package, sync (under its second name too), check, the check for a policy of the app's own, the checks of the app's files its own files import, its blocks and the check of its own secrets", () => {
    const builtin = builtinPackage();
    expect(Object.keys(builtin.commands ?? {})).toEqual(["sync", "sync-blocks", "check"]);
    expect(builtin.doctorChecks?.map((check) => check.name)).toEqual(["previewOwnSecrets"]);
    expect(builtin.checks?.map((check) => check.name)).toEqual([
      "policy",
      "src/lib/env.ts",
      "next.config.app.ts",
    ]);
    expect(builtin.blocks?.length).toBeGreaterThan(0);
  });

  it("gives, as the built-in package, nothing of the database", async () => {
    const builtin = builtinPackage();
    const commands = Object.keys(builtin.commands ?? {});
    for (const command of ["with-neon", "dev", "dev-setup", "run", "neon"]) {
      expect(commands, command).not.toContain(command);
    }
    expect(commands.filter((command) => command.startsWith("db:"))).toEqual([]);
    expect(builtin.buildSteps).toBeUndefined();
    // Every database variable shared by Production and Preview, and set nowhere: the doctor check names none of them.
    const variables = ["DATABASE_URL", "DATABASE_URL_UNPOOLED", "PRODUCTION_DATABASE_HOST"];
    const shared = variables.map((key, i) => ({
      id: `env_${i}`,
      key,
      type: "encrypted",
      target: ["production", "preview", "development"],
    }));
    for (const envs of [shared, []]) {
      for (const check of builtin.doctorChecks ?? []) {
        const findings = await check({ project: "app", framework: "nextjs", envs });
        expect(findings.filter((f) => variables.some((v) => f.message.includes(v)))).toEqual([]);
      }
    }
  });
});
