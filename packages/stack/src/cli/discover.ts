import { existsSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, join } from "node:path";
import { CORE_PACKAGE } from "../stack/contracts.ts";
import { readJsonFile } from "../vercel/index.ts";
import { CliError } from "./context.ts";

/** A stack package an app lists and has installed. */
export type Installed = {
  name: string;
  version: string;
  /** The installed package's real path. */
  dir: string;
  /** The file the app resolves for `<name>/stack`. */
  entry: string;
  /** The stack packages among its non-optional peers. */
  needs: string[];
};

type Manifest = {
  version?: string;
  exports?: unknown;
  peerDependencies?: Record<string, string>;
  peerDependenciesMeta?: Record<string, { optional?: boolean }>;
};

/** Node's lookup of a package from `from`: `node_modules/<name>` in `from` and each ancestor that is not itself a `node_modules` folder. */
function locate(name: string, from: string): string | undefined {
  for (let dir = from; ; dir = dirname(dir)) {
    if (basename(dir) !== "node_modules") {
      const candidate = join(dir, "node_modules", name);
      if (existsSync(join(candidate, "package.json"))) return realpathSync(candidate);
    }
    if (dirname(dir) === dir) return undefined;
  }
}

/** The installed package at `dir`'s manifest, which `name` is named for when it does not parse. */
function manifestOf(dir: string, name: string): Manifest {
  try {
    return (readJsonFile(join(dir, "package.json")) ?? {}) as Manifest;
  } catch {
    throw new CliError(
      `${name}: its package.json is not valid JSON: run \`pnpm install --force\`.`,
    );
  }
}

/** A stack package declares a `./stack` export. */
function isStackPackage(manifest: Manifest): boolean {
  const exports = manifest.exports;
  return typeof exports === "object" && exports !== null && "./stack" in exports;
}

const requiredPeers = (manifest: Manifest): string[] =>
  Object.keys(manifest.peerDependencies ?? {}).filter(
    (peer) => manifest.peerDependenciesMeta?.[peer]?.optional !== true,
  );

/** Names joined as prose: `A`, `A and B`, `A, B and C`. */
function joinNames(names: string[]): string {
  return names.length < 2
    ? names.join("")
    : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** Packages that lie on a cycle: each reaches itself through `needs`. */
function onCycle(stuck: Installed[]): string[] {
  const needs = new Map(stuck.map((p) => [p.name, p.needs]));
  const reaches = (from: string, target: string): boolean => {
    const seen = new Set<string>();
    const queue = [...(needs.get(from) ?? [])];
    for (let next = queue.pop(); next !== undefined; next = queue.pop()) {
      if (next === target) return true;
      if (seen.has(next)) continue;
      seen.add(next);
      queue.push(...(needs.get(next) ?? []));
    }
    return false;
  };
  return stuck
    .map((p) => p.name)
    .filter((name) => reaches(name, name))
    .sort();
}

/**
 * The stack packages the app at `cwd` lists in `dependencies` and `devDependencies`, each after the ones it needs (ties by name). Refuses with a `CliError` when `cwd` has no package.json, a listed package is not installed, a package is not at `coreVersion`, a stack peer is not listed, packages need each other, a package.json does not parse, or a package's `./stack` entry does not exist.
 */
export function discover(cwd: string, coreVersion: string): Installed[] {
  const manifest = join(cwd, "package.json");
  // Every command reads the app from its root, and `stack sync` writes there: a folder with no package.json is not an app's root.
  if (!existsSync(manifest)) {
    throw new CliError(`${cwd} has no package.json: run \`stack\` from the app's root.`);
  }
  let app: { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
  try {
    app = (readJsonFile(manifest) ?? {}) as typeof app;
  } catch {
    throw new CliError("package.json is not valid JSON: fix it, then run again.");
  }
  const listed = [
    ...new Set([...Object.keys(app.dependencies ?? {}), ...Object.keys(app.devDependencies ?? {})]),
  ].sort();

  const dirs = new Map<string, string>();
  const missing: string[] = [];
  for (const name of listed) {
    const dir = locate(name, cwd);
    if (dir) dirs.set(name, dir);
    else missing.push(`${name} is in package.json but not installed: run \`pnpm install\`.`);
  }
  if (missing.length > 0) throw new CliError(missing.join("\n"));

  const stack = listed.filter((name) => {
    const dir = dirs.get(name) as string;
    return name !== CORE_PACKAGE && isStackPackage(manifestOf(dir, name));
  });

  const wrong = stack
    .map((name) => ({ name, version: manifestOf(dirs.get(name) as string, name).version }))
    .filter((p) => p.version !== coreVersion);
  if (wrong.length > 0) {
    const parts = [
      ...wrong.map((p) => `${p.name} is ${p.version}`),
      `${CORE_PACKAGE} is ${coreVersion}`,
    ];
    throw new CliError(
      `${joinNames(parts)}: the suite is one version. Install every ${CORE_PACKAGE} package at ${coreVersion}.`,
    );
  }

  const unlisted: string[] = [];
  const found = new Map<string, Installed>();
  const require = createRequire(join(cwd, "package.json"));
  for (const name of stack) {
    const dir = dirs.get(name) as string;
    const manifest = manifestOf(dir, name);
    const needs: string[] = [];
    for (const peer of requiredPeers(manifest)) {
      if (peer === CORE_PACKAGE) continue;
      const peerDir = locate(peer, dir);
      if (!peerDir || !isStackPackage(manifestOf(peerDir, peer))) continue;
      if (stack.includes(peer)) needs.push(peer);
      else unlisted.push(`${name} needs ${peer}: \`pnpm add ${peer}@${coreVersion}\`.`);
    }
    let entry: string;
    try {
      entry = require.resolve(`${name}/stack`);
    } catch {
      throw new CliError(
        `${name}: its ./stack entry does not exist: build the package (\`pnpm -r build\` in a workspace) or run \`pnpm install\`.`,
      );
    }
    found.set(name, {
      name,
      version: manifest.version as string,
      dir,
      entry,
      needs: needs.sort(),
    });
  }
  if (unlisted.length > 0) throw new CliError(`${unlisted.sort().join("\n")} Nothing was run.`);

  const ordered: Installed[] = [];
  const pending = new Set(found.keys());
  for (;;) {
    const ready = [...pending]
      .filter((name) => (found.get(name) as Installed).needs.every((need) => !pending.has(need)))
      .sort()[0];
    if (ready === undefined) break;
    pending.delete(ready);
    ordered.push(found.get(ready) as Installed);
  }
  if (pending.size > 0) {
    const stuck = [...pending].map((name) => found.get(name) as Installed);
    throw new CliError(`${joinNames(onCycle(stuck))} need each other: nothing was run.`);
  }
  return ordered;
}
