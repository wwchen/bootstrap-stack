import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = fileURLToPath(new URL("../../..", import.meta.url));

type PackResult = { files: { path: string }[] }[];

function packedPaths(packageDir: string): string[] {
  const out = execFileSync("npm", ["pack", "--dry-run", "--json"], {
    cwd: packageDir,
    encoding: "utf8",
    // npm's lifecycle noise goes to stderr; only the JSON on stdout matters.
    stdio: ["ignore", "pipe", "ignore"],
  });
  const [result] = JSON.parse(out) as PackResult;
  return result.files.map((file) => file.path);
}

// Each published package carries the same guarantees.
const packages = [
  { dir: "packages/stack", extra: ["configs/", "blocks/", "files/"], bin: true },
  { dir: "packages/db", extra: ["blocks/", "files/"], bin: false },
  { dir: "packages/fe", extra: ["configs/", "blocks/", "files/"], bin: false },
  { dir: "packages/notify", extra: ["blocks/"], bin: false },
  { dir: "packages/auth", extra: ["blocks/", "files/"], bin: false },
  { dir: "packages/infra", extra: ["blocks/"], bin: false },
  { dir: "packages/connections", extra: [], bin: false },
  { dir: "packages/upgrade", extra: [], bin: true },
];

it("checks the tarball of every package under packages/", () => {
  const dirs = readdirSync(`${repoRoot}/packages`).map((name) => `packages/${name}`);
  expect(packages.map((p) => p.dir).sort()).toEqual(dirs.sort());
});

describe.each(packages)("published tarball: $dir", ({ dir, extra, bin }) => {
  const packageDir = `${repoRoot}/${dir}`;
  const pkg = JSON.parse(readFileSync(`${packageDir}/package.json`, "utf8")) as {
    bin?: Record<string, string>;
  };
  const paths = packedPaths(packageDir);

  it("contains the build, README and package.json", () => {
    expect(paths.some((p) => p.startsWith("dist/"))).toBe(true);
    for (const prefix of extra) expect(paths.some((p) => p.startsWith(prefix))).toBe(true);
    expect(paths).toContain("README.md");
    expect(paths).toContain("package.json");
    if (bin) {
      expect(Object.values(pkg.bin ?? {}).length).toBeGreaterThan(0);
      for (const entry of Object.values(pkg.bin ?? {})) {
        expect(paths).toContain(entry.replace(/^\.\//, ""));
      }
    }
  });

  it("carries the MIT licence, the same text as the repository's", () => {
    expect(paths).toContain("LICENSE");
    const licence = readFileSync(`${packageDir}/LICENSE`, "utf8");
    expect(licence).toBe(readFileSync(`${repoRoot}/LICENSE`, "utf8"));
    expect(licence).toMatch(/^MIT License\n\nCopyright \(c\) \d{4} Will Chen\n/);
  });

  it("contains no tests, sources, source maps, env files or logs", () => {
    const stray = paths.filter(
      (p) =>
        p.startsWith("test/") ||
        p.startsWith("src/") ||
        /(^|\/)\.env/.test(p) ||
        p.endsWith(".log") ||
        p.endsWith(".tsbuildinfo") ||
        // Source and declaration maps point at src/, which is not shipped.
        p.endsWith(".map") ||
        /^dist\/.*\.test\./.test(p),
    );
    expect(stray).toEqual([]);
  });
});
