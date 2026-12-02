import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { stackVitestConfig } from "../src/configs/vitest.ts";

const pkgRoot = fileURLToPath(new URL("../", import.meta.url));
const consumer = fileURLToPath(new URL("./fixtures/consumer/", import.meta.url));
const bin = (name: string) => `${pkgRoot}../../node_modules/.bin/${name}`;
const run = (cmd: string, args: string[]) =>
  spawnSync(cmd, args, { cwd: consumer, encoding: "utf8" });

describe("shared configs", () => {
  it("the consumer's tsconfig inherits the next plugin and the shared compiler options", () => {
    const res = run(`${pkgRoot}node_modules/.bin/tsc`, ["--showConfig", "-p", "tsconfig.json"]);
    expect(res.status, res.stderr).toBe(0);
    const { compilerOptions } = JSON.parse(res.stdout);
    expect(compilerOptions.plugins).toEqual([{ name: "next" }]);
    expect(compilerOptions).toMatchObject({ strict: true, moduleResolution: "bundler" });
  });

  it("the consumer resolves @/ against its own src, not the package's configs folder", () => {
    const res = run(`${pkgRoot}node_modules/.bin/tsc`, [
      "--noEmit",
      "--incremental",
      "false",
      "-p",
      "tsconfig.json",
    ]);
    expect(res.status, res.stdout + res.stderr).toBe(0);
  });

  it("biome check runs clean on a consumer file using configs/biome.json", () => {
    const res = run(bin("biome"), ["check", "src"]);
    expect(res.status, res.stdout + res.stderr).toBe(0);
  });

  it("the shared biome config enforces its formatter settings", () => {
    const res = spawnSync(bin("biome"), ["format", "--stdin-file-path=src/x.ts"], {
      cwd: consumer,
      encoding: "utf8",
      input: "export const a = 'x'\n",
    });
    expect(res.stdout).toBe('export const a = "x";\n');
  });
});

describe("stackVitestConfig", () => {
  it("runs setup files, forks and a fixed test-only secret", () => {
    const { test } = stackVitestConfig();
    expect(test?.setupFiles).toContain("@wwchen/stack/db/testing/isolate");
    expect(test?.environment).toBe("node");
    expect(test?.pool).toBe("forks");
    expect(test?.testTimeout).toBe(60000);
    expect(test?.hookTimeout).toBe(60000);
    expect(test?.env?.TZ).toBe("UTC");
    expect(test?.env?.BETTER_AUTH_SECRET).toContain("test-only");
    expect(String(test?.env?.BETTER_AUTH_SECRET).length).toBeGreaterThanOrEqual(32);
  });

  it("merges overrides instead of replacing setupFiles, env and include", () => {
    const base = stackVitestConfig().test;
    const { test, resolve } = stackVitestConfig({
      resolve: { alias: { "~": "/app/src" } },
      test: {
        setupFiles: ["tests/setup.ts"],
        env: { EXTRA: "1", TZ: "Europe/Paris" },
        include: ["custom/**/*.test.ts"],
        testTimeout: 5000,
      },
    });
    expect(test?.setupFiles).toEqual(["@wwchen/stack/db/testing/isolate", "tests/setup.ts"]);
    expect(test?.env).toMatchObject({
      EXTRA: "1",
      TZ: "Europe/Paris",
      BETTER_AUTH_SECRET: base?.env?.BETTER_AUTH_SECRET,
    });
    expect(test?.include).toEqual([...(base?.include ?? []), "custom/**/*.test.ts"]);
    expect(test?.testTimeout).toBe(5000);
    expect(resolve?.alias).toMatchObject({ "~": "/app/src" });
  });

  it("aliases @ to <root>/src, defaulting to the working directory", () => {
    expect(stackVitestConfig({}, { root: "/app" }).resolve?.alias).toEqual({ "@": "/app/src" });
    expect(stackVitestConfig().resolve?.alias).toEqual({ "@": `${process.cwd()}/src` });
  });

  it("merges an override alias with the @ alias", () => {
    const { resolve } = stackVitestConfig(
      { resolve: { alias: { "~": "/x", "@": "/custom" } } },
      { root: "/app" },
    );
    expect(resolve?.alias).toEqual({ "~": "/x", "@": "/custom" });
    const merged = stackVitestConfig({ resolve: { alias: { "~": "/x" } } }, { root: "/app" });
    expect(merged.resolve?.alias).toEqual({ "@": "/app/src", "~": "/x" });
  });

  it("accepts a single-string setupFiles override", () => {
    const { test } = stackVitestConfig({ test: { setupFiles: "tests/setup.ts" } });
    expect(test?.setupFiles).toEqual(["@wwchen/stack/db/testing/isolate", "tests/setup.ts"]);
  });
});
