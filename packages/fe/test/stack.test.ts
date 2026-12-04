import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import fe from "../src/stack.ts";

const text = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const pkg = JSON.parse(text("../package.json")) as { name: string; files: string[] };

describe("fe's ./stack entry", () => {
  it("gives the CLI fe's blocks and owned files", () => {
    const built = fe();
    expect(built.name).toBe("@wwchen/stack-fe");
    expect(built.name).toBe(pkg.name);
    expect(built.blocks?.map((b) => b.file)).toEqual(["AGENTS.md", "CLAUDE.md", ".gitignore"]);
    for (const { source } of built.blocks ?? []) expect(readFileSync(source, "utf8")).toBeTruthy();
    expect(built.files?.map((f) => f.path)).toEqual([
      ".claude/rules/stack-ui.md",
      ".storybook/main.ts",
      "storybook-deploy/vercel.json",
    ]);
    for (const { path, source } of built.files ?? []) {
      expect(fileURLToPath(source)).toBe(
        fileURLToPath(new URL(`../files/${path}`, import.meta.url)),
      );
      // JSON holds no comment: `stack check` catches an edit to it.
      if (!path.endsWith(".json")) {
        expect(readFileSync(source, "utf8")).toContain(
          "Owned by @wwchen/stack-fe: `stack sync` writes this file.",
        );
      }
    }
    const keys: Record<string, unknown> = built;
    for (const key of ["commands", "buildSteps", "doctorChecks", "runtime", "checks"]) {
      const value = keys[key];
      expect(value === undefined || Object.keys(value as object).length === 0, key).toBe(true);
    }
    for (const dir of ["blocks", "files", "configs"]) expect(pkg.files).toContain(dir);
  });

  it("imports only @wwchen/stack at load", () => {
    const source = text("../src/stack.ts");
    const specifiers = [
      ...source.matchAll(/\b(?:import|export)\s[^;]*?\bfrom\s*["']([^"']+)["']/g),
    ].map((m) => m[1]);
    expect(specifiers).toEqual(["@wwchen/stack"]);
  });

  it("its CLAUDE.md and AGENTS.md blocks are the Design system section", () => {
    for (const name of ["CLAUDE.md", "AGENTS.md"]) {
      const block = text(`../blocks/${name}`);
      expect(block, name).toContain("\n## Design system\n");
      expect(block, name).toContain("pnpm storybook:build");
      expect(block, name).toContain("@wwchen/stack-fe");
      expect(block, name).not.toContain("@wwchen/stack/ui");
      expect(block, name).not.toContain("@wwchen/stack/storybook");
    }
  });

  it("its .gitignore block ignores storybook-static", () => {
    expect(text("../blocks/gitignore").split("\n")).toContain("storybook-static");
  });

  it("its Biome config excludes storybook-static and parses Tailwind's directives", () => {
    expect(JSON.parse(text("../configs/biome.json"))).toEqual({
      root: false,
      $schema: "https://biomejs.dev/schemas/2.5.15/schema.json",
      files: { includes: ["!**/storybook-static"] },
      css: { parser: { tailwindDirectives: true } },
    });
  });
});
