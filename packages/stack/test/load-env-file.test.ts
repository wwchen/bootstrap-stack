import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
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

  it("skips a missing explicit path silently", () => {
    const target: Record<string, string | undefined> = {};
    expect(() => loadEnvFile(join(dir, "no-such-file"), target)).not.toThrow();
    expect(target).toEqual({});
  });

  describe("default .env in the working directory", () => {
    const run = (setup: (cwd: string) => void, check: () => void) => {
      const cwd = mkdtempSync(join(dir, "cwd-"));
      setup(cwd);
      const previous = process.cwd();
      process.chdir(cwd);
      try {
        check();
      } finally {
        process.chdir(previous);
      }
    };

    it("does nothing when .env is absent", () => {
      const target: Record<string, string | undefined> = {};
      run(
        () => {},
        () => expect(() => loadEnvFile(undefined, target)).not.toThrow(),
      );
      expect(target).toEqual({});
    });

    it("reads .env when ENV_FILE is blank, and does not treat the blank as a request", () => {
      const target: Record<string, string | undefined> = { ENV_FILE: "  " };
      run(
        (cwd) => writeFileSync(join(cwd, ".env"), "FROM_DEFAULT=yes\n"),
        () => loadEnvFile(undefined, target),
      );
      expect(target.FROM_DEFAULT).toBe("yes");
    });

    it("a blank ENV_FILE with no .env is not an error", () => {
      run(
        () => {},
        () => expect(() => loadEnvFile(undefined, { ENV_FILE: "" })).not.toThrow(),
      );
    });

    it("rethrows anything but ENOENT, such as .env being a directory", () => {
      run(
        (cwd) => mkdirSync(join(cwd, ".env")),
        () => expect(() => loadEnvFile(undefined, {})).toThrow(/EISDIR/),
      );
    });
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
