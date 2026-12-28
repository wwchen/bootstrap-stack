import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { StackPackage } from "@wwchen/stack";
import { describe, expect, it } from "vitest";

const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
  name: string;
  files: string[];
  exports: Record<string, unknown>;
};

const src = fileURLToPath(new URL("../src/", import.meta.url));

/** The files `entry` loads under `src/` and the packages they import: its static imports and re-exports, followed through its own relative ones. Comments are dropped first; a dynamic `import()` loads only when it runs. */
function loads(entry: string): { files: string[]; packages: string[] } {
  const files = new Set<string>();
  const packages: string[] = [];
  const walk = (file: string): void => {
    if (files.has(file)) return;
    files.add(file);
    const code = readFileSync(file, "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/(^|[^:])\/\/.*$/gm, "$1");
    for (const pattern of [
      /\b(?:import|export)\s(?!type\b)[^;]*?\bfrom\s*["']([^"']+)["']/g,
      /\bimport\s*["']([^"']+)["']/g,
    ]) {
      for (const [, specifier] of code.matchAll(pattern)) {
        if (specifier?.startsWith(".")) walk(resolve(dirname(file), specifier));
        else if (specifier) packages.push(specifier);
      }
    }
  };
  walk(join(src, entry));
  return { files: [...files].map((f) => relative(src, f).split("\\").join("/")), packages };
}

describe("the connections package's ./stack entry", () => {
  it("is a factory that takes no settings, and builds the package named as its package.json", async () => {
    const connections = (await import("../src/stack.ts")).default;
    expect(connections).toBeTypeOf("function");
    expect(connections.length).toBe(0);
    expect(connections().name).toBe(pkg.name);
    expect(pkg.exports).toHaveProperty("./stack");
    for (const dir of ["dist", "blocks", "files"]) expect(pkg.files).toContain(dir);
  });

  it("gives its CLAUDE.md, AGENTS.md and .env.example blocks, each a file in blocks/", async () => {
    const blocks = (await import("../src/stack.ts")).default().blocks ?? [];
    expect(blocks.map((b) => b.file)).toEqual(["AGENTS.md", "CLAUDE.md", ".env.example"]);
    for (const { source } of blocks) expect(existsSync(source), source.href).toBe(true);
  });

  it("owns .claude/rules/stack-connections.md, which loads in every app with the package", async () => {
    const files = (await import("../src/stack.ts")).default().files ?? [];
    expect(files.map((f) => f.path)).toEqual([".claude/rules/stack-connections.md"]);
    const [file] = files;
    if (!file) throw new Error("no owned file");
    expect(fileURLToPath(file.source)).toBe(
      fileURLToPath(new URL(`../files/${file.path}`, import.meta.url)),
    );
    const text = readFileSync(file.source, "utf8");
    const front = text.match(/^---\n([\s\S]*?)\n---\n/)?.[1] ?? "";
    expect(front).toMatch(/^description: .*\(owned by @wwchen\/stack-connections\)$/m);
    expect(front).not.toMatch(/^paths:/m);
    expect(text).toContain("Owned by @wwchen/stack-connections: `stack sync` writes this file.");
  });

  it("gives its env fragment, and no commands, build steps, checks, health check or tracing", async () => {
    const built: StackPackage = (await import("../src/stack.ts")).default();
    expect(built.runtime).toEqual({
      env: { from: "@wwchen/stack-connections/env", name: "connectionsEnv" },
    });
    expect(built.commands).toBeUndefined();
    expect(built.buildSteps).toBeUndefined();
    expect(built.checks).toBeUndefined();
    expect(built.doctorChecks?.map((check) => check.name)).toEqual([
      "previewOwnKey",
      "productionKey",
    ]);
  });

  it("brings stack launch one variable, TOKEN_ENCRYPTION_KEY, made for Production and Preview", async () => {
    const launch = (await import("../src/stack.ts")).default().launch;
    expect(await launch()).toEqual({
      variables: [
        { name: "TOKEN_ENCRYPTION_KEY", environments: ["production", "preview"], value: "made" },
      ],
    });
  });

  // Every `stack` command loads this module, so it loads the core's contracts alone: no drizzle-orm, no node:crypto, no `@wwchen/stack/vercel` (the doctor's checks import it when they run).
  it("loads nothing at load but @wwchen/stack", async () => {
    await import("../src/stack.ts");
    const { files, packages } = loads("stack.ts");
    expect(files).toEqual(["stack.ts"]);
    expect(packages).toEqual(["@wwchen/stack"]);
    expect(
      [...files, ...packages].filter((p) => /drizzle-orm|\/vercel\/?|node:crypto/.test(p)),
    ).toEqual([]);
  });
});
