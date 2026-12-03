import { existsSync, readFileSync } from "node:fs";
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
      return {};
    },
  });

  it("is named for the package, gives its blocks and does not load the app's auth object", () => {
    expect(composed.name).toBe("@wwchen/stack-auth");
    expect(composed.blocks.map((b) => b.file)).toEqual(["AGENTS.md", "CLAUDE.md", ".env.example"]);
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

  // Every `stack` command imports this module through the app's stack.config.ts, so it loads neither Better Auth nor Next.
  it("imports nothing at load", () => {
    const text = readFileSync(new URL("../src/stack.ts", import.meta.url), "utf8");
    expect(text).not.toMatch(/^\s*import\b/m);
  });
});
