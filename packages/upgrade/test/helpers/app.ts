import { execFileSync, spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { afterEach, expect } from "vitest";
import type { ExecOptions } from "../../src/context.ts";
import { exec, runUpgrade } from "../../src/index.ts";

export const repo = fileURLToPath(new URL("../../../../", import.meta.url));
export const example = join(repo, "examples", "basic");
export const read = (root: string, path: string) => readFileSync(join(root, path), "utf8");

/** The template's stack.config.ts, as it renders for an app with sign-in (`basic`) and for one without (`minimal`). */
export const templateConfig = (example: "basic" | "minimal") =>
  read(join(repo, "examples", example), "stack.config.ts");

/** The stack's version in the workspace, the one the fixtures install. */
export const stackVersion = (
  JSON.parse(read(repo, "packages/stack/package.json")) as { version: string }
).version;

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

export function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "stack-upgrade-"));
  dirs.push(dir);
  return dir;
}

function put(root: string, files: Record<string, string>): void {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
}

/**
 * A copy of a fixture app, plus `extra` files, as a git repository with every file tracked (or no repository at all). Its node_modules holds only the installed stack's package.json, at `installed` (the workspace's version unless given), untracked as an install's would be.
 */
export function appFrom(
  fixture: string,
  opts: {
    extra?: Record<string, string>;
    git?: boolean;
    untracked?: Record<string, string>;
    installed?: string;
  } = {},
): string {
  const root = tempDir();
  cpSync(fixture, root, { recursive: true });
  put(root, opts.extra ?? {});
  if (opts.git ?? true) {
    execFileSync("git", ["init", "-q"], { cwd: root });
    execFileSync("git", ["add", "-A"], { cwd: root });
  }
  put(root, opts.untracked ?? {});
  const stack = { name: "@wwchen/stack", version: opts.installed ?? stackVersion };
  put(root, { "node_modules/@wwchen/stack/package.json": `${JSON.stringify(stack)}\n` });
  return root;
}

/** The workspace's Biome, the version the template installs. */
const biome = join(repo, "node_modules", ".bin", "biome");

/** Runs Biome in `root`, as `pnpm exec biome` would, with `input` on its stdin. */
export function runBiome(root: string, args: string[], input?: string) {
  const run = spawnSync(biome, args, { cwd: root, encoding: "utf8", input });
  return { stdout: run.stdout, stderr: run.stderr, code: run.status ?? 1 };
}

export type Call = { command: string; args: string[]; options?: ExecOptions };

/** Runs the upgrade in `root`: git for real, `pnpm exec biome` for real (or answered with `biomeCode` and `biomeStderr`), any other `pnpm` recorded and answered with `pnpmCode`. */
export async function upgrade(
  root: string,
  opts: {
    args?: string[];
    pnpmCode?: number;
    biomeCode?: number;
    biomeStderr?: string;
    env?: Record<string, string>;
  } = {},
) {
  const calls: Call[] = [];
  const out: string[] = [];
  const err: string[] = [];
  const code = await runUpgrade(opts.args ?? [], {
    env: opts.env ?? {},
    cwd: root,
    log: (m) => out.push(m),
    error: (m) => err.push(m),
    exec: async (command, execArgs, options) => {
      calls.push({ command, args: execArgs, options });
      if (command === "git") return exec(command, execArgs, options);
      const at = execArgs.indexOf("biome");
      if (command === "pnpm" && execArgs[at - 1] === "exec") {
        if (opts.biomeCode !== undefined) {
          return { stdout: "", stderr: opts.biomeStderr ?? "", code: opts.biomeCode };
        }
        return runBiome(execArgs[1] as string, execArgs.slice(at + 1), options?.input);
      }
      return { stdout: "", code: command === "pnpm" ? (opts.pnpmCode ?? 0) : 1 };
    },
  });
  const pnpm = calls.filter((c) => c.command === "pnpm").map((c) => c.args);
  return { code, out: out.join("\n"), err: err.join("\n"), pnpm };
}

/** Every file under `root` but `.git` and `node_modules`, path -> text. */
export function snapshot(root: string): Record<string, string> {
  const files: Record<string, string> = {};
  for (const entry of readdirSync(root, { recursive: true, encoding: "utf8" })) {
    const path = entry.split(sep).join("/");
    if (/(^|\/)(\.git|node_modules)(\/|$)/.test(path)) continue;
    try {
      files[path] = readFileSync(join(root, entry), "utf8");
    } catch {
      // A directory.
    }
  }
  return files;
}

/** Every file under `dir`, as paths relative to it. */
export const filesIn = (dir: string) =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) =>
      join(entry.parentPath, entry.name)
        .slice(dir.length + 1)
        .split(sep)
        .join("/"),
    )
    .sort();

/** The paths whose text differs between two snapshots, or that only one has. */
export const changed = (before: Record<string, string>, after: Record<string, string>) =>
  [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter((path) => before[path] !== after[path])
    .sort();

/** An expected file's text. The upgrade adds packages at the stack's version, which each release bumps, so an expected file names it `<stack version>`. */
export const expectedText = (dir: string, path: string) =>
  read(dir, path).replaceAll("<stack version>", stackVersion);

/** Installs `root`'s packages as an app's would be: the example app's `node_modules`, with the workspace's own `@wwchen/*` packages (their built `dist`). */
export function installModules(root: string): void {
  const modules = join(root, "node_modules");
  const stack = join(modules, "@wwchen", "stack");
  if (existsSync(stack) && lstatSync(stack).isSymbolicLink()) return;
  rmSync(modules, { recursive: true, force: true });
  mkdirSync(join(modules, "@wwchen"), { recursive: true });
  const installed = join(example, "node_modules");
  for (const name of readdirSync(installed)) {
    if (name !== "@wwchen") symlinkSync(realpathSync(join(installed, name)), join(modules, name));
  }
  for (const name of readdirSync(join(installed, "@wwchen"))) {
    symlinkSync(realpathSync(join(installed, "@wwchen", name)), join(modules, "@wwchen", name));
  }
}

/** Runs the app's installed `stack sync`, as Copier's last task does after the upgrade: it writes the files the packages own and the modules it generates. */
export function stackSync(root: string): void {
  installModules(root);
  const cli = join(root, "node_modules", "@wwchen", "stack", "dist", "cli", "index.js");
  const run = spawnSync(process.execPath, [cli, "sync"], { cwd: root, encoding: "utf8" });
  if (run.status !== 0) throw new Error(`stack sync failed:\n${run.stdout}${run.stderr}`);
}

/** Type-checks `root` with its own tsconfig as Copier's tasks leave it: its packages installed by `installModules`, then `stack sync`. */
export function typecheck(root: string): string[] {
  stackSync(root);
  const config = ts.getParsedCommandLineOfConfigFile(join(root, "tsconfig.json"), undefined, {
    ...ts.sys,
    onUnRecoverableConfigFileDiagnostic: (d) => {
      throw new Error(ts.flattenDiagnosticMessageText(d.messageText, "\n"));
    },
  });
  if (!config) throw new Error("no tsconfig");
  const program = ts.createProgram(config.fileNames, { ...config.options, incremental: false });
  expect(program.getRootFileNames().map((f) => relative(root, f))).toContain("src/db/schema.ts");
  return ts.getPreEmitDiagnostics(program).map((d) => {
    const where = d.file
      ? `${relative(root, d.file.fileName)}:${d.file.getLineAndCharacterOfPosition(d.start ?? 0).line + 1}: `
      : "";
    return where + ts.flattenDiagnosticMessageText(d.messageText, "\n");
  });
}

/** A copy of an example the template renders (`basic`, every package; `minimal`, the core, infra and fe alone), as a git repository with its installed node_modules. */
export function exampleCopy(name = "basic"): string {
  const source = join(repo, "examples", name);
  const root = tempDir();
  cpSync(source, root, {
    recursive: true,
    filter: (path) => !/(^|\/)(node_modules|\.next)$/.test(relative(source, path)),
  });
  // The app's stack.config.ts imports the packages it lists, and the upgrade reads the stack's installed version.
  symlinkSync(join(source, "node_modules"), join(root, "node_modules"));
  execFileSync("git", ["init", "-q"], { cwd: root });
  execFileSync("git", ["add", "-A"], { cwd: root });
  return root;
}
