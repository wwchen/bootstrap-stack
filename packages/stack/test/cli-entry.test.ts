import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { exec } from "../src/cli/index.ts";

const built = fileURLToPath(new URL("../dist/cli/index.js", import.meta.url));

// `import.meta.main` needs Node 24.2+, and engines allows any 24.x. The entry check must work on every Node the package accepts, through the symlinked bin a package manager installs.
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

describe("exec", () => {
  // How `reset-preview --set-vercel` hands a URL to `vercel env add`: never in an argument.
  it("hands `input` to the child's stdin, whole", async () => {
    const value = "postgres://fake:fake@ep-fake-1.example/db";
    const echo =
      "process.stdin.setEncoding('utf8');let s='';process.stdin.on('data',d=>s+=d);process.stdin.on('end',()=>process.stdout.write(String(s.length)))";
    const { stdout, code } = await exec(process.execPath, ["-e", echo], { input: value });
    expect(code).toBe(0);
    expect(stdout).toBe(String(value.length));
  });

  it("shows none of the child's stderr when `quiet`, and hands it back only then", () => {
    const entry = new URL("../src/cli/index.ts", import.meta.url).href;
    const runWith = (options: string) =>
      spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          `import { exec } from ${JSON.stringify(entry)};
          const { stdout, stderr } = await exec(process.execPath, ["-e", "console.log('answer'); console.error('noise')"], ${options});
          process.stdout.write(stdout + JSON.stringify(stderr ?? null));`,
        ],
        { encoding: "utf8" },
      );
    const loud = runWith("{}");
    const quiet = runWith("{ quiet: true }");
    expect([loud.stdout, quiet.stdout]).toEqual(["answer\nnull", 'answer\n"noise\\n"']);
    expect(loud.stderr).toContain("noise");
    expect(quiet.stderr).not.toContain("noise");
  });
});
