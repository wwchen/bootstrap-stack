import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as Record<
  string,
  Record<string, string> | undefined
>;

const SECTIONS = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"];
const names = (section: string) => Object.keys(pkg[section] ?? {});
const src = fileURLToPath(new URL("../src/", import.meta.url));

/** Every specifier a file imports or re-exports: `import … from`, `import "…"`, `export … from`, and `import("…")`. */
function specifiers(text: string): string[] {
  return [
    /\b(?:import|export)\s[^;]*?\bfrom\s*["']([^"']+)["']/g,
    /\bimport\s*["']([^"']+)["']/g,
    /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g,
  ].flatMap((pattern) => [...text.matchAll(pattern)].map((m) => m[1] as string));
}

// Auth depends on the core, never the reverse: the core is a peer (the app installs one copy) and a devDependency (for this package's own build and tests).
describe("package boundary", () => {
  it("takes @wwchen/stack only as a peer and a devDependency", () => {
    expect(pkg.peerDependencies?.["@wwchen/stack"]).toBe("workspace:*");
    expect(pkg.devDependencies?.["@wwchen/stack"]).toBe("workspace:*");
    for (const section of ["dependencies", "optionalDependencies"]) {
      expect(names(section), section).not.toContain("@wwchen/stack");
    }
  });

  // The app lists notify itself, so `stack` finds it; a dependency would hide it from the app's package.json.
  it("takes @wwchen/stack-notify as a peer and a devDependency, never a dependency", () => {
    expect(pkg.peerDependencies?.["@wwchen/stack-notify"]).toBe("workspace:*");
    expect(pkg.devDependencies?.["@wwchen/stack-notify"]).toBe("workspace:*");
    expect(names("dependencies")).not.toContain("@wwchen/stack-notify");
  });

  // The user commands reach the app's database through the database package's branches, which the app lists itself.
  it("takes @wwchen/stack-db as a peer and a devDependency, never a dependency", () => {
    expect(pkg.peerDependencies?.["@wwchen/stack-db"]).toBe("workspace:*");
    expect(pkg.devDependencies?.["@wwchen/stack-db"]).toBe("workspace:*");
    expect(names("dependencies")).not.toContain("@wwchen/stack-db");
  });

  it("names no other @wwchen/stack-* package than @wwchen/stack-notify and @wwchen/stack-db", () => {
    const peers = ["@wwchen/stack-notify", "@wwchen/stack-db"];
    for (const section of SECTIONS) {
      const others = names(section).filter(
        (name) => name.startsWith("@wwchen/stack-") && !peers.includes(name),
      );
      expect(others, section).toEqual([]);
    }
    const imported = readdirSync(src, { recursive: true, encoding: "utf8" })
      .filter((f) => /\.tsx?$/.test(f))
      .flatMap((f) => specifiers(readFileSync(join(src, f), "utf8")).map((s) => `${f}: ${s}`))
      .filter((line) => /: @wwchen\/stack-(?!(?:notify|db)(?:\/|$))/.test(line));
    expect(imported).toEqual([]);
  });
});
