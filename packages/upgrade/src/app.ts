// The app around the edits: which files are its source, which stack it has installed, and its own Biome.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { type ExecOptions, type UpgradeDeps, UpgradeError } from "./context.ts";
import { STACK } from "./modules.ts";
import { NODE_MODULES, PACKAGE_JSON } from "./paths.ts";

const SOURCE = /\.(ts|tsx|mts)$/;
const SKIPPED_DIRS = new Set([NODE_MODULES, ".next", "dist"]);
const BIOME = "@biomejs/biome";

/** An installed package's package.json in the app. */
const installed = (root: string, name: string) => join(root, NODE_MODULES, name, PACKAGE_JSON);

/** `pnpm` with `args`, in the app's root. */
export const pnpm = (deps: UpgradeDeps, args: string[], options?: ExecOptions) =>
  deps.exec("pnpm", ["--dir", deps.cwd, ...args], options);

/** The app's files whose paths match `pattern` (TypeScript unless given), relative to its root: those git tracks, or, outside a repository, every one outside dependencies and build output. */
export async function sourceFiles(deps: UpgradeDeps, pattern: RegExp = SOURCE): Promise<string[]> {
  const isSource = (path: string) =>
    pattern.test(path) &&
    !path.split("/").includes(NODE_MODULES) &&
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
  const path = installed(root, STACK);
  if (!existsSync(path)) return undefined;
  return (JSON.parse(readFileSync(path, "utf8")) as { version?: string }).version;
}

/** Whether the app has Biome installed. */
export const hasBiome = (root: string) => existsSync(installed(root, BIOME));

/** How many lines of what Biome said a failure is reported with. */
const REASON_LINES = 3;

/**
 * One file's text as the app's own Biome formats it, its linter off: a moved specifier can sort differently (`@wwchen/stack/http` before `@wwchen/stack-fe`), an edited call can outgrow its line, and the app's lint checks both. The text goes through stdin, so nothing is written before every file is worked out. When Biome fails on it, the first lines it said instead.
 */
export async function format(
  deps: UpgradeDeps,
  path: string,
  text: string,
): Promise<{ text: string } | { reason: string[] }> {
  const {
    stdout,
    stderr = "",
    code,
  } = await pnpm(
    deps,
    ["exec", "biome", "check", "--write", "--linter-enabled=false", `--stdin-file-path=${path}`],
    { input: text },
  );
  if (code === 0 && (stdout !== "" || text === "")) {
    return { text: keepHeaderAgainstImports(text, stdout) };
  }
  const said = stderr
    // biome-ignore lint/suspicious/noControlCharactersInRegex: the escape that starts a terminal colour code.
    .replace(/\u001b\[[0-9;]*m/g, "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  if (said.length > 0) return { reason: said.slice(0, REASON_LINES) };
  return { reason: [code === 0 ? "it printed nothing" : `it exited with code ${code}`] };
}

/** The comments a file opens with, each on its own lines, through the newline after the last. */
const HEADER = /^(?:(?:\/\/[^\n]*|\/\*[\s\S]*?\*\/)\n)+/;

/**
 * `formatted`, with a file's opening comments kept directly above its first import as they were in `text`. Biome's import organizer puts a blank line under them whenever it moves the import that was first, which a moved specifier can do (`@wwchen/stack-connections` sorts after `@wwchen/stack-auth`), and the app's lint accepts either.
 */
export function keepHeaderAgainstImports(text: string, formatted: string): string {
  const header = HEADER.exec(text)?.[0];
  if (header === undefined || !text.startsWith("import ", header.length)) return formatted;
  if (!formatted.startsWith(header) || !formatted.startsWith("\nimport ", header.length)) {
    return formatted;
  }
  return header + formatted.slice(header.length + 1);
}
