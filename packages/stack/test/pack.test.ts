import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const packageDir = fileURLToPath(new URL("..", import.meta.url));

const pkg = JSON.parse(readFileSync(`${packageDir}/package.json`, "utf8")) as {
  bin: Record<string, string>;
};

type PackResult = { files: { path: string }[] }[];

function packedPaths(): string[] {
  const out = execFileSync("npm", ["pack", "--dry-run", "--json"], {
    cwd: packageDir,
    encoding: "utf8",
    // npm's lifecycle noise goes to stderr; only the JSON on stdout matters.
    stdio: ["ignore", "pipe", "ignore"],
  });
  const [result] = JSON.parse(out) as PackResult;
  return result.files.map((file) => file.path);
}

describe("published tarball", () => {
  const paths = packedPaths();

  it("contains the build, configs, blocks, README and the bin entry", () => {
    expect(paths.some((p) => p.startsWith("dist/"))).toBe(true);
    expect(paths.some((p) => p.startsWith("configs/"))).toBe(true);
    expect(paths.some((p) => p.startsWith("blocks/"))).toBe(true);
    expect(paths).toContain("README.md");
    expect(paths).toContain("package.json");
    for (const bin of Object.values(pkg.bin)) expect(paths).toContain(bin.replace(/^\.\//, ""));
  });

  it("carries the MIT licence, the same text as the repository's", () => {
    expect(paths).toContain("LICENSE");
    const licence = readFileSync(`${packageDir}/LICENSE`, "utf8");
    expect(licence).toBe(readFileSync(`${packageDir}/../../LICENSE`, "utf8"));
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
