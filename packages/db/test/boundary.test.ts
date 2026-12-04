import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
  name: string;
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

/** The files `entry` loads, relative to `root`, and the packages they import: its static imports and re-exports, followed through its own relative ones. */
function loads(root: string, entry: string): { files: string[]; packages: string[] } {
  const files = new Set<string>();
  const packages: string[] = [];
  const walk = (file: string): void => {
    if (files.has(file)) return;
    files.add(file);
    for (const specifier of specifiers(readFileSync(file, "utf8"), false)) {
      if (!specifier.startsWith(".")) packages.push(specifier);
      else {
        const target = resolve(dirname(file), specifier);
        expect(existsSync(target), `${relative(root, file)} imports ${specifier}`).toBe(true);
        walk(target);
      }
    }
  };
  walk(join(root, entry));
  return { files: [...files].map((f) => relative(root, f).split("\\").join("/")), packages };
}

// The database depends on the core, never the reverse, and on no other package: the core is a peer (the app installs one copy) and a devDependency (for this package's own build and tests).
describe("package boundary", () => {
  it("declares @wwchen/stack only as a peer and a devDependency, and no other @wwchen package", () => {
    expect(pkg.peerDependencies?.["@wwchen/stack"]).toBe("workspace:*");
    expect(pkg.devDependencies?.["@wwchen/stack"]).toBe("workspace:*");
    for (const section of ["dependencies", "optionalDependencies"]) {
      expect(Object.keys(pkg[section] ?? {}), section).not.toContain("@wwchen/stack");
    }
    for (const section of SECTIONS) {
      const others = Object.keys(pkg[section] ?? {}).filter((n) => n.startsWith("@wwchen/stack-"));
      expect(others, section).toEqual([]);
    }
  });

  it("imports no other @wwchen package", () => {
    const imported = readdirSync(src, { recursive: true, encoding: "utf8" })
      .filter((f) => /\.tsx?$/.test(f))
      .flatMap((f) => specifiers(readFileSync(join(src, f), "utf8"), true).map((s) => `${f}: ${s}`))
      .filter((line) => /: @wwchen\//.test(line) && !/: @wwchen\/stack(?:\/|$)/.test(line));
    expect(imported).toEqual([]);
  });

  // Every `stack` command imports this module, so what it loads is what the built file and its static imports and re-exports load. Each command's module, the migrate step and the doctor's checks are dynamic imports, made only when they run.
  it("loads neither pg nor drizzle-orm from ./stack: only its command table and the core's root", () => {
    const dist = fileURLToPath(new URL("../dist/", import.meta.url));
    const entry = join(dist, "stack.js");
    expect(existsSync(entry), `${entry}: build the package first (pnpm -r build)`).toBe(true);
    const { files, packages } = loads(dist, "stack.js");
    expect(files.sort()).toEqual(["cli/commands.js", "stack.js"]);
    // At most the core's root, for its shared names: it loads its contracts alone (the core's boundary test holds it to that).
    expect(packages.filter((s) => s !== "@wwchen/stack")).toEqual([]);
  });

  // `.` is bundled into the app's runtime; the commands read the package's package.json at load and reach the PGlite helpers and the Vercel CLI, so nothing under src/cli/ may be in its graph. `./branches` is the commands' own export.
  it("keeps src/cli/ and the Vercel reader out of the runtime entry's graph", () => {
    const { files, packages } = loads(src, "index.ts");
    expect(files.length).toBeGreaterThan(1);
    expect(files.filter((f) => f.startsWith("cli/"))).toEqual([]);
    expect(packages.filter((s) => s.startsWith("@wwchen/stack/"))).toEqual([]);
  });

  // The app's env.ts loads `./env`: zod alone, never the driver.
  it("keeps ./env to zod", () => {
    expect(loads(src, "env.ts")).toEqual({ files: ["env.ts"], packages: ["zod"] });
  });
});
