import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const packageDir = fileURLToPath(new URL("..", import.meta.url));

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
    expect(paths).toContain("dist/cli/index.js");
  });

  it("contains no tests, sources, env files or logs", () => {
    const stray = paths.filter(
      (p) =>
        p.startsWith("test/") ||
        p.startsWith("src/") ||
        /(^|\/)\.env/.test(p) ||
        p.endsWith(".log"),
    );
    expect(stray).toEqual([]);
  });
});
