import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

export type Pkg = {
  name: string;
  version?: string;
  stack?: boolean;
  peers?: string[];
  optionalPeers?: string[];
  listed?: boolean;
  dev?: boolean;
  /** Writes no file at its `./stack` entry, as a workspace package not yet built. */
  built?: boolean;
};

const roots: string[] = [];
/** Removes every app `layout` made; call it from `afterEach`. */
export function removeLayouts(): void {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
}

/** Lays out a pnpm-shaped app: real folders under `.pnpm`, peers as sibling symlinks, a top-level link per listed package. */
export function layout(packages: Pkg[], extraDependencies: Record<string, string> = {}): string {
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
    if (p.built !== false) writeFileSync(join(dir, "dist/stack.js"), "export default {};\n");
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
