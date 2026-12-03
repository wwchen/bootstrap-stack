import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { notifyEnv } from "../src/env.ts";
import { notify } from "../src/stack.ts";

const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
  files: string[];
  exports: Record<string, unknown>;
};

describe("notify()", () => {
  const composed = notify();

  it("is named for the package and gives a block for each file it has rules for", () => {
    expect(composed.name).toBe("@wwchen/stack-notify");
    expect(composed.blocks.map((b) => b.file)).toEqual([
      "AGENTS.md",
      "CLAUDE.md",
      ".gitignore",
      ".env.example",
    ]);
  });

  it("points each block at a file the published package ships", () => {
    expect(pkg.files).toContain("blocks");
    expect(Object.keys(pkg.exports)).toContain("./stack");
    for (const { source } of composed.blocks) {
      const path = fileURLToPath(source);
      expect(existsSync(path), path).toBe(true);
      expect(path).toContain("/packages/notify/blocks/");
    }
  });

  it("lists exactly the package's env variables in its .env.example block, with empty values", () => {
    const source = composed.blocks.find((b) => b.file === ".env.example")?.source as URL;
    const names = readFileSync(source, "utf8")
      .split("\n")
      .filter((l) => /^[A-Z_]+=/.test(l));
    expect(names).toEqual(Object.keys(notifyEnv.schema).map((n) => `${n}=`));
  });

  it("ignores the sink file at its default path", () => {
    const source = composed.blocks.find((b) => b.file === ".gitignore")?.source as URL;
    expect(readFileSync(source, "utf8").split("\n")).toContain(
      notifyEnv.schema.MAGIC_LINK_SINK_PATH.parse(undefined),
    );
  });

  // Every `stack` command imports this module through the app's stack.config.ts.
  it("imports nothing at load", () => {
    const text = readFileSync(new URL("../src/stack.ts", import.meta.url), "utf8");
    expect(text).not.toMatch(/^\s*import\b/m);
  });
});
