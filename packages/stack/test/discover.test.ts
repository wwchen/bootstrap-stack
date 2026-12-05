import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { CliError } from "../src/cli/context.ts";
import { discover } from "../src/cli/discover.ts";
import { layout, removeLayouts } from "./helpers/layout.ts";

afterEach(removeLayouts);

const names = (root: string) => discover(root, "1.0.0").map((p) => p.name);
const refusal = (root: string, coreVersion = "1.0.0") => {
  try {
    discover(root, coreVersion);
  } catch (error) {
    expect(error).toBeInstanceOf(CliError);
    return (error as Error).message;
  }
  throw new Error("discover did not refuse");
};

describe("discover", () => {
  it("takes the stack packages in dependencies and devDependencies, and nothing else", () => {
    const root = layout(
      [
        { name: "@scope/db" },
        { name: "@scope/infra", dev: true },
        { name: "plain", stack: false },
        { name: "@wwchen/stack", stack: false },
      ],
      {},
    );
    const found = discover(root, "1.0.0");
    expect(found.map((p) => p.name)).toEqual(["@scope/db", "@scope/infra"]);
    expect(found[0]?.version).toBe("1.0.0");
    expect(found[0]?.dir).toMatch(/\.pnpm\/@scope\+db@1\.0\.0\/node_modules\/@scope\/db$/);
    expect(found[0]?.entry).toMatch(/dist\/stack\.js$/);
  });

  it("orders each package after the stack packages it needs, ties by name", () => {
    const root = layout([
      { name: "@scope/auth", peers: ["@scope/db", "@scope/notify"] },
      { name: "@scope/notify" },
      { name: "@scope/db" },
      { name: "@scope/infra" },
    ]);
    expect(names(root)).toEqual(["@scope/db", "@scope/infra", "@scope/notify", "@scope/auth"]);
    expect(discover(root, "1.0.0").find((p) => p.name === "@scope/auth")?.needs).toEqual([
      "@scope/db",
      "@scope/notify",
    ]);
  });

  it("refuses a stack peer the app does not list", () => {
    const root = layout([
      { name: "@scope/auth", peers: ["@scope/db"] },
      { name: "@scope/db", listed: false },
    ]);
    expect(refusal(root)).toBe(
      "@scope/auth needs @scope/db: `pnpm add @scope/db@1.0.0`. Nothing was run.",
    );
  });

  it("names every unlisted peer, one line each", () => {
    const root = layout([
      { name: "@scope/auth", peers: ["@scope/db", "@scope/notify"] },
      { name: "@scope/db", listed: false },
      { name: "@scope/notify", listed: false },
    ]);
    expect(refusal(root)).toBe(
      [
        "@scope/auth needs @scope/db: `pnpm add @scope/db@1.0.0`.",
        "@scope/auth needs @scope/notify: `pnpm add @scope/notify@1.0.0`. Nothing was run.",
      ].join("\n"),
    );
  });

  // Connected accounts' tokens live in the app's database: its package's peers name the database package, and not sign-in.
  describe("an app that lists @wwchen/stack-connections", () => {
    const peers = Object.keys(
      (
        JSON.parse(
          readFileSync(new URL("../../connections/package.json", import.meta.url), "utf8"),
        ) as { peerDependencies: Record<string, string> }
      ).peerDependencies,
    );

    it("is refused without @wwchen/stack-db, naming the fix", () => {
      const root = layout([
        { name: "@wwchen/stack-connections", peers },
        { name: "@wwchen/stack-db", listed: false },
      ]);
      expect(refusal(root)).toBe(
        "@wwchen/stack-connections needs @wwchen/stack-db: `pnpm add @wwchen/stack-db@1.0.0`. Nothing was run.",
      );
    });

    it("loads it after @wwchen/stack-db, with no sign-in", () => {
      const root = layout([
        { name: "@wwchen/stack-connections", peers },
        { name: "@wwchen/stack-db" },
      ]);
      expect(names(root)).toEqual(["@wwchen/stack-db", "@wwchen/stack-connections"]);
    });
  });

  it("ignores optional peers and peers that are not stack packages", () => {
    const root = layout([
      { name: "@scope/auth", peers: ["react", "@scope/db"], optionalPeers: ["@scope/notify"] },
      { name: "@scope/db" },
      { name: "@scope/notify", listed: false },
      { name: "react", stack: false, listed: false },
    ]);
    expect(names(root)).toEqual(["@scope/db", "@scope/auth"]);
  });

  it("refuses a listed dependency that is not installed", () => {
    const root = layout([{ name: "@scope/db" }], { "@scope/db": "1.0.0" });
    rmSync(join(root, "node_modules/@scope/db"));
    expect(refusal(root)).toBe(
      "@scope/db is in package.json but not installed: run `pnpm install`.",
    );
  });

  it("refuses a version other than the core's, naming each", () => {
    expect(refusal(layout([{ name: "@scope/db", version: "0.9.0" }]))).toBe(
      "@scope/db is 0.9.0 and @wwchen/stack is 1.0.0: the suite is one version. Install every @wwchen/stack package at 1.0.0.",
    );
    const two = layout([
      { name: "@scope/db", version: "0.9.0" },
      { name: "@scope/auth", version: "0.8.0" },
      { name: "@scope/infra" },
    ]);
    expect(refusal(two)).toBe(
      "@scope/auth is 0.8.0, @scope/db is 0.9.0 and @wwchen/stack is 1.0.0: the suite is one version. Install every @wwchen/stack package at 1.0.0.",
    );
  });

  it("refuses a cycle, naming it", () => {
    const root = layout([
      { name: "@scope/a", peers: ["@scope/b"] },
      { name: "@scope/b", peers: ["@scope/a"] },
    ]);
    expect(refusal(root)).toBe("@scope/a and @scope/b need each other: nothing was run.");
  });

  it("names only the packages on a cycle", () => {
    const root = layout([
      { name: "@scope/a", peers: ["@scope/b"] },
      { name: "@scope/b", peers: ["@scope/c"] },
      { name: "@scope/c", peers: ["@scope/a"] },
      { name: "@scope/d", peers: ["@scope/a"] },
      { name: "@scope/e" },
    ]);
    expect(refusal(root)).toBe("@scope/a, @scope/b and @scope/c need each other: nothing was run.");
  });

  it("never takes the core, or a need on it, even when the core exports ./stack", () => {
    const root = layout([
      { name: "@wwchen/stack" },
      { name: "@scope/db", peers: ["@wwchen/stack"] },
    ]);
    const found = discover(root, "1.0.0");
    expect(found.map((p) => p.name)).toEqual(["@scope/db"]);
    expect(found[0]?.needs).toEqual([]);
  });

  it("refuses a folder with no package.json, naming the folder and the fix", () => {
    const root = layout([{ name: "@scope/db" }]);
    rmSync(join(root, "package.json"));
    expect(refusal(root)).toBe(`${root} has no package.json: run \`stack\` from the app's root.`);
  });

  it("refuses an app package.json that is not valid JSON, naming the file", () => {
    const root = layout([{ name: "@scope/db" }]);
    writeFileSync(join(root, "package.json"), "{ not json");
    expect(refusal(root)).toBe("package.json is not valid JSON: fix it, then run again.");
  });

  it("refuses a listed package whose package.json is not valid JSON, naming the package", () => {
    const root = layout([{ name: "@scope/db" }]);
    writeFileSync(join(root, "node_modules/@scope/db/package.json"), "{ not json");
    expect(refusal(root)).toBe(
      "@scope/db: its package.json is not valid JSON: run `pnpm install --force`.",
    );
  });

  it("refuses a stack package whose ./stack entry cannot be found, naming the package", () => {
    const root = layout([{ name: "@scope/db", built: false }]);
    expect(refusal(root)).toBe(
      "@scope/db: its ./stack entry does not exist: build the package (`pnpm -r build` in a workspace) or run `pnpm install`.",
    );
  });
});
