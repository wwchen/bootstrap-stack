import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import infra from "../src/stack.ts";

const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
  name: string;
  files: string[];
  exports: Record<string, unknown>;
} & Record<string, Record<string, string> | undefined>;

const SECTIONS = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"];
const src = fileURLToPath(new URL("../src/", import.meta.url));

/** Every specifier code imports or re-exports: `import … from`, `import "…"`, `export … from`, and, with `dynamic`, `import("…")`. Comments are dropped first. */
function specifiers(text: string, dynamic: boolean): string[] {
  const code = text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
  return [
    /\b(?:import|export)\s[^;]*?\bfrom\s*["']([^"']+)["']/g,
    /\bimport\s*["']([^"']+)["']/g,
    ...(dynamic ? [/\bimport\s*\(\s*["']([^"']+)["']\s*\)/g] : []),
  ].flatMap((pattern) => [...code.matchAll(pattern)].map((m) => m[1] as string));
}

// Infra depends on the core, never the reverse, and on no other package: the core is a peer (the app installs one copy) and a devDependency (for this package's own build and tests).
describe("package boundary", () => {
  it("declares only @wwchen/stack, as a peer", () => {
    expect(pkg.peerDependencies).toEqual({ "@wwchen/stack": "workspace:*" });
    expect(pkg.devDependencies?.["@wwchen/stack"]).toBe("workspace:*");
    expect(Object.keys(pkg.dependencies ?? {})).toEqual([]);
    expect(Object.keys(pkg.optionalDependencies ?? {})).toEqual([]);
    for (const section of SECTIONS) {
      const others = Object.keys(pkg[section] ?? {}).filter((n) => n.startsWith("@wwchen/stack-"));
      expect(others, section).toEqual([]);
    }
  });

  it("imports from the stack only its root entry and its Vercel reader, and no other @wwchen package", () => {
    const imported = readdirSync(src, { recursive: true, encoding: "utf8" })
      .filter((f) => /\.tsx?$/.test(f))
      .flatMap((f) => specifiers(readFileSync(join(src, f), "utf8"), true).map((s) => `${f}: ${s}`))
      .filter((line) => /: @wwchen\//.test(line) && !/: @wwchen\/stack(?:\/vercel)?$/.test(line));
    expect(imported).toEqual([]);
  });

  // Every `stack` command imports this module through the app's stack.config.ts, so what it loads is what the built file and its static imports and re-exports load. Each command's module (and with the doctor and `launch`, the Vercel CLI wrapper) is a dynamic import, made only when that command runs.
  it("imports nothing at load: no command's module, no Better Auth, no Next", () => {
    const dist = fileURLToPath(new URL("../dist/", import.meta.url));
    const entry = join(dist, "stack.js");
    expect(existsSync(entry), `${entry}: build the package first (pnpm -r build)`).toBe(true);
    const files = new Set<string>();
    const packages: string[] = [];
    const walk = (file: string): void => {
      if (files.has(file)) return;
      files.add(file);
      for (const specifier of specifiers(readFileSync(file, "utf8"), false)) {
        if (specifier.startsWith(".")) walk(resolve(dirname(file), specifier));
        else packages.push(specifier);
      }
    };
    walk(entry);
    const loaded = [...files].map((f) => relative(dist, f));
    expect(loaded).toEqual(["stack.js"]);
    expect(packages.filter((s) => /^(?:better-auth|next)(?:\/|$)/.test(s))).toEqual([]);
    // The core's root, for its shared names: it loads its contracts alone (the core's boundary test holds it to that).
    expect(packages).toEqual(["@wwchen/stack"]);
  });
});

describe("infra", () => {
  const composed = infra();

  it("is named for the package and gives vercel-build, doctor and launch", () => {
    expect(composed.name).toBe(pkg.name);
    expect(Object.keys(composed.commands)).toEqual(["vercel-build", "doctor", "launch"]);
    expect(composed.blocks.map((b) => b.file)).toEqual(["AGENTS.md", "CLAUDE.md"]);
  });

  it("points each block at a file the published package ships", () => {
    expect(pkg.files).toEqual(["dist", "blocks"]);
    expect(Object.keys(pkg.exports)).toEqual(["./stack"]);
    for (const { source } of composed.blocks) {
      const path = fileURLToPath(source);
      expect(existsSync(path), path).toBe(true);
      expect(path).toContain("/packages/infra/blocks/");
    }
  });

  it("holds the Commands rows for its three commands", () => {
    const text = (file: string) =>
      readFileSync(composed.blocks.find((b) => b.file === file)?.source as URL, "utf8");
    expect(text("CLAUDE.md")).toContain("| Build | `pnpm build` · on Vercel: `stack vercel-build`");
    for (const file of ["CLAUDE.md", "AGENTS.md"]) {
      expect(text(file), file).toContain("| Check the Vercel project's setup | `stack doctor`");
      expect(text(file), file).toContain(
        "| Put the app live, or see what it still lacks | `stack launch`",
      );
    }
  });
});
