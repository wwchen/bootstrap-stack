import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { authEnv } from "../src/env.ts";
import { authCommands } from "../src/stack.ts";

const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
  files: string[];
  exports: Record<string, unknown>;
};

describe("authCommands()", () => {
  let loaded = false;
  const composed = authCommands({
    auth: async () => {
      loaded = true;
      throw new Error("the app's auth object is not loaded here");
    },
  });

  it("is named for the package, gives its commands and blocks, and does not load the app's auth object", async () => {
    expect(composed.name).toBe("@wwchen/stack-auth");
    expect(Object.keys(composed.commands)).toEqual(["user:create", "user:role"]);
    expect(composed.blocks.map((b) => b.file)).toEqual(["AGENTS.md", "CLAUDE.md", ".env.example"]);
    // Loading a command loads its module, not the app's auth object: only running it does.
    expect(typeof (await composed.commands["user:create"]())).toBe("function");
    expect(typeof (await composed.commands["user:role"]())).toBe("function");
    expect(loaded).toBe(false);
  });

  it("points each block at a file the published package ships", () => {
    expect(pkg.files).toContain("blocks");
    expect(Object.keys(pkg.exports)).toContain("./stack");
    for (const { source } of composed.blocks) {
      const path = fileURLToPath(source);
      expect(existsSync(path), path).toBe(true);
      expect(path).toContain("/packages/auth/blocks/");
    }
  });

  it("lists exactly the package's env variables in its .env.example block, with empty values", () => {
    const source = composed.blocks.find((b) => b.file === ".env.example")?.source as URL;
    const names = readFileSync(source, "utf8")
      .split("\n")
      .filter((l) => /^[A-Z_]+=/.test(l));
    expect(names).toEqual(Object.keys(authEnv.schema).map((n) => `${n}=`));
  });

  // Every `stack` command imports this module through the app's stack.config.ts, so what it loads is what the built file and its static imports and re-exports load. The user commands' module (Better Auth, Next and the package's index behind it) is a dynamic import, made only when a command runs.
  it("imports nothing at load: no Better Auth, no Next, not the package's index", () => {
    const dist = fileURLToPath(new URL("../dist/", import.meta.url));
    const entry = join(dist, "stack.js");
    expect(existsSync(entry), `${entry}: build the package first (pnpm -r build)`).toBe(true);
    const files = new Set<string>();
    const packages: string[] = [];
    const walk = (file: string): void => {
      if (files.has(file)) return;
      files.add(file);
      const code = readFileSync(file, "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/(^|[^:])\/\/.*$/gm, "$1");
      for (const pattern of [
        /\b(?:import|export)\s[^;]*?\bfrom\s*["']([^"']+)["']/g,
        /\bimport\s*["']([^"']+)["']/g,
      ]) {
        for (const [, specifier] of code.matchAll(pattern)) {
          if (specifier?.startsWith(".")) walk(resolve(dirname(file), specifier));
          else if (specifier) packages.push(specifier);
        }
      }
    };
    walk(entry);
    const loaded = [...files].map((f) => relative(dist, f));
    expect(loaded).toContain("stack.js");
    expect(loaded.filter((f) => /^(?:index\.js|better-auth\/|commands\/)/.test(f))).toEqual([]);
    expect(packages.filter((s) => /^(?:better-auth|next)(?:\/|$)/.test(s))).toEqual([]);
    // `@wwchen/stack` is imported for its types alone, which the build erases.
    expect(packages).toEqual([]);
  });
});
