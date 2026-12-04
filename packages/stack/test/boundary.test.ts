import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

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

  // Every package's `stack.config.ts` entry imports the core's root for its shared names, and every `stack` command loads those entries: the root loads the contracts alone, which import types only.
  it("keeps @wwchen/stack's root light", () => {
    const entry = readFileSync(join(src, "index.ts"), "utf8");
    const runtime = entry.match(/^export (?!type\b)[\s\S]*?from "([^"]+)";$/gm) ?? [];
    expect(runtime.map((line) => line.replace(/^[\s\S]*from "([^"]+)";$/, "$1"))).toEqual([
      "./stack/contracts.ts",
    ]);
    expect(entry.match(/^import\b/gm)).toBeNull();
  });

  // `@wwchen/stack/vercel` is for packages' `stack` commands: it loads nothing but Node's own modules and the contracts, which import types only, and nothing in `@wwchen/stack/db`'s runtime graph reaches it.
  it("keeps @wwchen/stack/vercel light", () => {
    const entry = join(src, "vercel", "index.ts");
    const specs = specifiers(readFileSync(entry, "utf8"));
    expect(specs.filter((s) => !s.startsWith("node:"))).toEqual(["../stack/contracts.ts"]);
    const contracts = readFileSync(join(src, "stack", "contracts.ts"), "utf8");
    expect(contracts.match(/^import\b.*$/gm)).toEqual(['import type { z } from "zod";']);
  });

  // `@wwchen/stack/db` is bundled into the app's runtime; the CLI reads the package's package.json at load and reaches the PGlite helpers, so nothing under src/cli/ may be in its graph. `@wwchen/stack/db/branches` is the CLI's own export.
  it("keeps src/cli/ and src/vercel/ out of @wwchen/stack/db's import graph", () => {
    const seen = new Set<string>();
    const walk = (file: string): void => {
      if (seen.has(file)) return;
      seen.add(file);
      for (const specifier of specifiers(readFileSync(file, "utf8"))) {
        if (!specifier.startsWith(".")) continue;
        const target = resolve(dirname(file), specifier);
        expect(existsSync(target), `${relative(root, file)} imports ${specifier}`).toBe(true);
        walk(target);
      }
    };
    walk(join(src, "db", "index.ts"));
    expect(seen.size).toBeGreaterThan(1);
    expect(
      [...seen].map((f) => relative(src, f)).filter((f) => /^(?:cli|vercel)\//.test(f)),
    ).toEqual([]);
  });
});
