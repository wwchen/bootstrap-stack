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
  it("runs setup files and forks, and sets only TZ", () => {
    const { test } = stackVitestConfig({}, { fragments: [] });
    expect(test?.setupFiles).toEqual([]);
    expect(test?.environment).toBe("node");
    expect(test?.pool).toBe("forks");
    expect(test?.testTimeout).toBe(60000);
    expect(test?.hookTimeout).toBe(60000);
    expect(test?.env).toEqual({ TZ: "UTC" });
  });

  it("sets test.env to TZ, each fragment's test values and the app's env, the app's winning", () => {
    const fragments = [
      { name: "aEnv", schema: {}, testValues: { A: "a", SHARED: "fragment-a" } },
      { name: "bEnv", schema: {}, testValues: { B: "b", SHARED: "fragment-b" } },
      { name: "cEnv", schema: {} },
    ];
    const { test } = stackVitestConfig(
      { test: { env: { APP: "1", A: "app", TZ: "Europe/Paris" } } },
      { fragments },
    );
    expect(test?.env).toEqual({
      TZ: "Europe/Paris",
      A: "app",
      B: "b",
      SHARED: "fragment-b",
      APP: "1",
    });
    expect(stackVitestConfig({}, { fragments }).test?.env).toEqual({
      TZ: "UTC",
      A: "a",
      B: "b",
      SHARED: "fragment-b",
    });
  });

  it("merges overrides instead of replacing setupFiles, env and include", () => {
    const base = stackVitestConfig({}, { fragments: [] }).test;
    const { test, resolve } = stackVitestConfig(
      {
        resolve: { alias: { "~": "/app/src" } },
        test: {
          setupFiles: ["tests/setup.ts"],
          env: { EXTRA: "1", TZ: "Europe/Paris" },
          include: ["custom/**/*.test.ts"],
          testTimeout: 5000,
        },
      },
      { fragments: [] },
    );
    expect(test?.setupFiles).toEqual(["tests/setup.ts"]);
    expect(test?.env).toEqual({ EXTRA: "1", TZ: "Europe/Paris" });
    expect(test?.include).toEqual([...(base?.include ?? []), "custom/**/*.test.ts"]);
    expect(test?.testTimeout).toBe(5000);
    expect(resolve?.alias).toMatchObject({ "~": "/app/src" });
  });

  it("aliases @ to <root>/src, defaulting to the working directory", () => {
    expect(stackVitestConfig({}, { root: "/app", fragments: [] }).resolve?.alias).toEqual({
      "@": "/app/src",
    });
    expect(stackVitestConfig({}, { fragments: [] }).resolve?.alias).toEqual({
      "@": `${process.cwd()}/src`,
    });
  });

  it("merges an override alias with the @ alias", () => {
    const { resolve } = stackVitestConfig(
      { resolve: { alias: { "~": "/x", "@": "/custom" } } },
      { root: "/app", fragments: [] },
    );
    expect(resolve?.alias).toEqual({ "~": "/x", "@": "/custom" });
    const merged = stackVitestConfig(
      { resolve: { alias: { "~": "/x" } } },
      { root: "/app", fragments: [] },
    );
    expect(merged.resolve?.alias).toEqual({ "@": "/app/src", "~": "/x" });
  });

  it("accepts a single-string setupFiles override", () => {
    const { test } = stackVitestConfig(
      { test: { setupFiles: "tests/setup.ts" } },
      { fragments: [] },
    );
    expect(test?.setupFiles).toEqual(["tests/setup.ts"]);
  });

  // Without the fragments an app's tests would get no package's test values, the database's closed-port DATABASE_URL among them, and could reach a real database.
  it("refuses a call that passes no fragments, saying what to pass", () => {
    const refusal =
      'stackVitestConfig: pass the packages\' test values: stackVitestConfig(…, { fragments }), with `fragments` from "./src/stack/env.ts".';
    const loose = stackVitestConfig as (...args: unknown[]) => unknown;
    expect(() => loose()).toThrow(refusal);
    expect(() => loose({})).toThrow(refusal);
    expect(() => loose({}, { root: "/app" })).toThrow(refusal);
  });
});
