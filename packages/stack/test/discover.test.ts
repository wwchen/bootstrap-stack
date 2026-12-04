import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { CliError } from "../src/cli/context.ts";
import { discover } from "../src/cli/discover.ts";

type Pkg = {
  name: string;
  version?: string;
  stack?: boolean;
  peers?: string[];
  optionalPeers?: string[];
  listed?: boolean;
  dev?: boolean;
};

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** Lays out a pnpm-shaped app: real folders under `.pnpm`, peers as sibling symlinks, a top-level link per listed package. */
function layout(packages: Pkg[], extraDependencies: Record<string, string> = {}): string {
  const root = mkdtempSync(join(tmpdir(), "discover-"));
  roots.push(root);
  const real = (p: Pkg) =>
    join(
      root,
      "node_modules/.pnpm",
      `${p.name.replace("/", "+")}@${p.version ?? "1.0.0"}`,
      "node_modules",
      p.name,
    );
  const byName = new Map(packages.map((p) => [p.name, p]));
  const dependencies: Record<string, string> = { ...extraDependencies };
  const devDependencies: Record<string, string> = {};
  for (const p of packages) {
    const dir = real(p);
    mkdirSync(join(dir, "dist"), { recursive: true });
    writeFileSync(join(dir, "dist/stack.js"), "export default {};\n");
    const peers = [...(p.peers ?? []), ...(p.optionalPeers ?? [])];
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({
        name: p.name,
        version: p.version ?? "1.0.0",
        ...(p.stack === false
          ? {}
          : { exports: { "./stack": { types: "./dist/stack.d.ts", default: "./dist/stack.js" } } }),
        peerDependencies: Object.fromEntries(peers.map((n) => [n, "*"])),
        peerDependenciesMeta: Object.fromEntries(
          (p.optionalPeers ?? []).map((n) => [n, { optional: true }]),
        ),
      }),
    );
    for (const peer of peers) {
      const target = byName.get(peer);
      if (!target) continue;
      const link = join(dir.slice(0, -p.name.length), ...peer.split("/"));
      mkdirSync(dirname(link), { recursive: true });
      symlinkSync(real(target), link);
    }
  }
  for (const p of packages) {
    if (p.listed === false) continue;
    const link = join(root, "node_modules", ...p.name.split("/"));
    mkdirSync(dirname(link), { recursive: true });
    symlinkSync(real(p), link);
    (p.dev ? devDependencies : dependencies)[p.name] = p.version ?? "1.0.0";
  }
  writeFileSync(join(root, "package.json"), JSON.stringify({ dependencies, devDependencies }));
  return root;
}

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
});
