import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadEnvFile } from "../src/env/index.ts";

const dir = mkdtempSync(join(tmpdir(), "stack-load-env-"));
const fileWith = (name: string, contents: string): string => {
  const path = join(dir, name);
  writeFileSync(path, contents);
  return path;
};

describe("loadEnvFile", () => {
  it("loads keys, comments, quotes and blank lines", () => {
    const path = fileWith(
      "basic",
      ["# comment", "", "A=1", 'B="two words"', "C='3'", "  D = 4  ", "NOEQ", "=x"].join("\n"),
    );
    const target: Record<string, string | undefined> = {};
    loadEnvFile(path, target);
    expect(target).toEqual({ A: "1", B: "two words", C: "3", D: "4" });
  });

  it("never overrides an existing variable", () => {
    const path = fileWith("override", "A=from-file\nB=from-file\n");
    const target: Record<string, string | undefined> = { A: "real" };
    loadEnvFile(path, target);
    expect(target).toEqual({ A: "real", B: "from-file" });
  });

  it("does nothing when the default .env is absent", () => {
    const target: Record<string, string | undefined> = {};
    expect(() => loadEnvFile(join(dir, "no-such-file"), target)).not.toThrow();
    expect(target).toEqual({});
  });

  it("reads the file ENV_FILE names when no path is given", () => {
    const path = fileWith("named", "FROM_NAMED=yes\n");
    const target: Record<string, string | undefined> = { ENV_FILE: path };
    loadEnvFile(undefined, target);
    expect(target.FROM_NAMED).toBe("yes");
  });

  it("throws, naming ENV_FILE, when an explicit ENV_FILE is missing", () => {
    const target: Record<string, string | undefined> = { ENV_FILE: join(dir, "nope") };
    expect(() => loadEnvFile(undefined, target)).toThrow(/ENV_FILE=.*nope: no such file/);
  });

  it("defaults to process.env", () => {
    const path = fileWith("proc", "STACK_LOAD_TEST_KEY=loaded\n");
    try {
      loadEnvFile(path);
      expect(process.env.STACK_LOAD_TEST_KEY).toBe("loaded");
    } finally {
      delete process.env.STACK_LOAD_TEST_KEY;
    }
  });
});
