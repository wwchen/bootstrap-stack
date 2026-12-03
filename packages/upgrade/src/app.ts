// The app around the edits: which files are its source, which stack it has installed, and its own Biome.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { type UpgradeDeps, UpgradeError } from "./context.ts";

const SOURCE = /\.(ts|tsx|mts)$/;
const SKIPPED_DIRS = new Set(["node_modules", ".next", "dist"]);

/** The app's TypeScript files, relative to its root: those git tracks, or, outside a repository, every one outside dependencies and build output. */
export async function sourceFiles(deps: UpgradeDeps): Promise<string[]> {
  const isSource = (path: string) =>
    SOURCE.test(path) &&
    !path.split("/").includes("node_modules") &&
    existsSync(join(deps.cwd, path));
  if (!insideGit(deps.cwd)) return walk(deps.cwd).filter(isSource);
  const { stdout, code } = await deps.exec("git", ["-C", deps.cwd, "ls-files", "-z"]);
  if (code !== 0) throw new UpgradeError(`stack-upgrade: git ls-files failed in ${deps.cwd}`);
  return stdout.split("\0").filter(Boolean).filter(isSource);
}

function insideGit(dir: string): boolean {
  for (let at = dir; ; at = dirname(at)) {
    if (existsSync(join(at, ".git"))) return true;
    if (dirname(at) === at) return false;
  }
}

function walk(root: string, dir = root): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return SKIPPED_DIRS.has(entry.name) ? [] : walk(root, path);
    return entry.isFile() ? [relative(root, path).split(sep).join("/")] : [];
  });
}

/** The version of `@wwchen/stack` the app has installed, read from its package.json in node_modules (never imported); undefined when it has none. */
export function installedStackVersion(root: string): string | undefined {
  const path = join(root, "node_modules", "@wwchen", "stack", "package.json");
  if (!existsSync(path)) return undefined;
  return (JSON.parse(readFileSync(path, "utf8")) as { version?: string }).version;
}

/**
 * Formats the files just written with the app's own Biome, its linter off: a moved specifier can sort differently (`@wwchen/stack/http` before `@wwchen/stack/ui`), an edited call can outgrow its line, and the app's lint checks both. Skipped when the app has no Biome; false when Biome failed.
 */
export async function tidy(deps: UpgradeDeps, paths: string[]): Promise<boolean> {
  if (paths.length === 0) return true;
  if (!existsSync(join(deps.cwd, "node_modules", "@biomejs", "biome", "package.json"))) return true;
  const { code } = await deps.exec("pnpm", [
    "--dir",
    deps.cwd,
    "exec",
    "biome",
    "check",
    "--write",
    "--linter-enabled=false",
    "--no-errors-on-unmatched",
    "--files-ignore-unknown=true",
    ...[...paths].sort().map((path) => join(deps.cwd, path)),
  ]);
  return code === 0;
}
