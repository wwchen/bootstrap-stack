import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const built = fileURLToPath(new URL("../dist/cli/index.js", import.meta.url));

// `import.meta.main` needs Node 24.2+, and engines allows any 24.x. The entry check must work on
// every Node the package accepts, through the symlinked bin a package manager installs.
describe("the stack bin", () => {
  it("does not rely on import.meta.main", () => {
    const source = readFileSync(new URL("../src/cli/index.ts", import.meta.url), "utf8");
    expect(source).not.toMatch(/^[^/*\n]*import\.meta\.main/m);
  });

  it("runs when invoked through a symlink, as node_modules/.bin links it", () => {
    const dir = mkdtempSync(join(tmpdir(), "stack-bin-"));
    try {
      const link = join(dir, "stack");
      symlinkSync(built, link);
      const run = spawnSync(process.execPath, [link, "nope"], { encoding: "utf8" });
      expect(run.status).toBe(2);
      expect(run.stderr).toContain("usage: stack <command>");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
