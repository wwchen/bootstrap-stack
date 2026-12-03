#!/usr/bin/env node
// `stack-upgrade`: moves the app in the working directory onto this release of `@wwchen/stack`. Run as `pnpm dlx @wwchen/stack-upgrade@<version>` (Copier's task on `copier update`, or by hand), never installed in the app. It refuses unless the app has that version of the stack installed, then runs the suite move and this release's edits. Every edit is worked out before any file is written, each is a no-op on an app already moved, and whatever it cannot rewrite is printed as `<file>:<line>: <what to do>`, with exit 0.
import { spawn } from "node:child_process";
import { realpathSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { installedStackVersion, sourceFiles, tidy } from "./app.ts";
import {
  AppFiles,
  type ExecOptions,
  type ExecResult,
  OWN_VERSION,
  type UpgradeDeps,
  UpgradeError,
} from "./context.ts";
import {
  ADDED,
  type AppFacts,
  type FileEdit,
  fileEdits,
  importsConnections,
  STACK_CONFIG,
  stackConfig,
} from "./release-0-10/index.ts";
import {
  addPackages,
  dependsOn,
  moveImports,
  RELEASE_AGE_EXCLUDE,
  releaseAgeEdit,
  SUITE,
  suitePackages,
  WORKSPACE,
} from "./suite.ts";
import {
  applyEdits,
  hasConflictMarkers,
  lineOf,
  mapPos,
  parse,
  syntaxError,
  type Todo,
  type Ts,
} from "./syntax.ts";

export type { UpgradeDeps };

const UPGRADE = "@wwchen/stack-upgrade";
/** Where the lines to do by hand are also written, when set: the copier-update workflow lists them in the upgrade PR. */
export const TODO_FILE_VARIABLE = "STACK_UPGRADE_TODO_FILE";

/** The testable entry: every outside effect arrives through `deps`; the exit code comes back. */
export async function runUpgrade(argv: string[], deps: UpgradeDeps): Promise<number> {
  try {
    return await upgrade(argv, deps);
  } catch (error) {
    deps.error(error instanceof Error ? error.message : String(error));
    return 1;
  }
}

async function upgrade(argv: string[], deps: UpgradeDeps): Promise<number> {
  if (argv.length > 0)
    throw new UpgradeError("usage: stack-upgrade (in the app's root, with no arguments)");
  const version = deps.version ?? OWN_VERSION;
  const files = new AppFiles(deps.cwd);
  const pkgText = files.read("package.json");
  if (pkgText === undefined)
    throw new UpgradeError(`stack-upgrade: no package.json in ${deps.cwd}`);
  if (hasConflictMarkers(pkgText)) {
    throw new UpgradeError("package.json: resolve the merge conflict, then run the upgrade again");
  }
  const installed = installedStackVersion(deps.cwd);
  if (installed !== version) {
    throw new UpgradeError(
      installed === undefined
        ? `Upgrade @wwchen/stack to ${version} first: it is not installed (run pnpm install).`
        : `Upgrade @wwchen/stack to ${version} first: ${installed} is installed.`,
    );
  }
  const ts = (await import("typescript")).default;

  const lines: string[] = [];
  const todos: string[] = [];
  const packages = addPackages(pkgText, [...SUITE, ...ADDED], version);
  files.write("package.json", packages.text);
  if (packages.added.length > 0) {
    lines.push(
      `package.json: added ${packages.added.map((name) => `${name} ${packages.spec}`).join(", ")}`,
    );
  }

  const texts = new Map<string, string>();
  for (const path of await sourceFiles(deps)) {
    const text = files.read(path) as string;
    if (hasConflictMarkers(text))
      todos.push(`${path}: resolve the merge conflict, then run the upgrade again`);
    else texts.set(path, text);
  }
  const facts: AppFacts = {
    dependsOn: (name) => dependsOn(packages.text, name),
    importsConnections: [...texts].some(
      ([path, text]) =>
        text.includes("@wwchen/stack/connections") && importsConnections(ts, parse(ts, path, text)),
    ),
  };
  const moved: string[] = [];
  const rewritten: string[] = [];
  for (const [path, text] of texts) {
    const edited = editFile(ts, path, text, [moveImports], fileEdits(facts, path));
    files.write(path, edited.text);
    if (edited.suite) moved.push(path);
    if (edited.release) rewritten.push(path);
    todos.push(...edited.todos);
  }
  if (moved.length > 0) lines.push(listed(moved, "imports moved to the suite's packages in"));

  const config = stackConfig(ts, (path) => files.read(path), facts.dependsOn);
  if (config.text !== undefined) {
    files.write(STACK_CONFIG, config.text);
    lines.push(
      `${STACK_CONFIG}: written, composing ${config.composed.map((name) => `${name}()`).join(", ")}`,
    );
  }
  todos.push(...config.todos);
  if (rewritten.length > 0)
    lines.push(listed(rewritten, `rewritten for @wwchen/stack ${version} in`));

  const workspace = files.read(WORKSPACE);
  if (workspace !== undefined && hasConflictMarkers(workspace)) {
    todos.push(`${WORKSPACE}: resolve the merge conflict, then run the upgrade again`);
  } else {
    // The upgrade package itself is exempt too, so the next release's upgrade runs on the day it ships.
    const exempt = [...suitePackages(packages.text), UPGRADE].sort();
    const edit = releaseAgeEdit(workspace, exempt);
    if (edit.text !== undefined) files.write(WORKSPACE, edit.text);
    if (edit.added.length > 0) {
      lines.push(`${WORKSPACE}: ${RELEASE_AGE_EXCLUDE} now lists ${edit.added.join(", ")}`);
    }
    if (edit.manual.length > 0) todos.push(edit.manual.join("\n"));
  }

  const written = files.paths();
  files.commit();
  if (
    !(await tidy(
      deps,
      written.filter((path) => /\.(ts|tsx|mts)$/.test(path)),
    ))
  ) {
    todos.push("Biome could not format the files above; run `pnpm lint:fix`.");
  }
  lines.push(...todos);
  if (lines.length === 0) {
    deps.log("stack-upgrade: nothing to change");
    return 0;
  }
  // A listed path is indented under its heading; every other line names the command.
  const prefixed = (part: string) => (part.startsWith("  ") ? part : `stack-upgrade: ${part}`);
  deps.log(lines.flatMap((line) => line.split("\n").map(prefixed)).join("\n"));
  const todoFile = deps.env[TODO_FILE_VARIABLE];
  if (todoFile && todos.length > 0) writeFileSync(todoFile, `${todos.join("\n")}\n`);

  // stack.config.ts imports @wwchen/stack-infra, and every `stack` command loads that config: Copier's next tasks (`stack db:upgrade`, `stack sync-blocks`) fail unless the packages just added are installed. So the install runs here, before the upgrade exits, never after. A new exemption from the release-age hold takes an install too, to settle the lockfile.
  if (!files.changed("package.json") && !written.includes(WORKSPACE)) return 0;
  // In CI pnpm defaults to a frozen lockfile, which the packages just added would fail.
  const { code } = await deps.exec("pnpm", ["--dir", deps.cwd, "install", "--no-frozen-lockfile"], {
    inherit: true,
  });
  if (code !== 0) deps.error("stack-upgrade: pnpm install failed; run it again in the app.");
  return code;
}

const listed = (paths: string[], what: string) =>
  [
    `${what} ${paths.length} ${paths.length === 1 ? "file" : "files"}:`,
    ...[...paths].sort().map((path) => `  ${path}`),
  ].join("\n");

/**
 * One file through the suite move's edit and then this release's, each on the text the one before left. Every line to do by hand is counted in the text as finally rewritten. A file that does not parse is left as it is and named, when any edit would touch it.
 */
function editFile(
  ts: Ts,
  path: string,
  original: string,
  suite: FileEdit[],
  release: FileEdit[],
): { text: string; suite: boolean; release: boolean; todos: string[] } {
  let text = original;
  let pending: Todo[] = [];
  const changed = { suite: false, release: false };
  for (const [group, edits] of [
    ["suite", suite],
    ["release", release],
  ] as const) {
    for (const edit of edits) {
      const change = edit(ts, parse(ts, path, text), path);
      pending = [...pending, ...change.todos].map((todo) => ({
        ...todo,
        pos: mapPos(change.edits, todo.pos),
      }));
      const next = applyEdits(text, change.edits);
      if (next !== text) changed[group] = true;
      text = next;
    }
  }
  if (text !== original || pending.length > 0) {
    const broken = syntaxError(ts, parse(ts, path, original));
    if (broken) {
      return {
        text: original,
        suite: false,
        release: false,
        todos: [
          `${path}:${lineOf(original, broken.pos)}: does not parse (${broken.message}); fix it, then run the upgrade again`,
        ],
      };
    }
  }
  const todos = pending
    .sort((a, b) => a.pos - b.pos)
    .map((todo) => todo.say(lineOf(text, todo.pos)));
  return { text, ...changed, todos };
}

/**
 * Runs a program with an argument array (never a shell), forwarding signals to an inherited child.
 */
export function exec(
  command: string,
  args: string[],
  options: ExecOptions = {},
): Promise<ExecResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      stdio: options.inherit ? "inherit" : ["ignore", "pipe", "inherit"],
    });
    let stdout = "";
    child.stdout?.on("data", (chunk) => {
      stdout += chunk;
    });
    const forward = (signal: NodeJS.Signals) => () => child.kill(signal);
    const handlers = (["SIGINT", "SIGTERM"] as const).map((s) => [s, forward(s)] as const);
    if (options.inherit) for (const [s, h] of handlers) process.on(s, h);
    child.on("error", reject);
    child.on("close", (code, signal) => {
      for (const [s, h] of handlers) process.off(s, h);
      resolve({ stdout, code: code ?? (signal ? 1 : 0) });
    });
  });
}

/** Whether Node is running this file as its program, through any symlink (node_modules/.bin). */
function isEntryPoint(): boolean {
  const program = process.argv[1];
  if (!program) return false;
  try {
    return realpathSync(program) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
}

// The one place that reads process.env.
if (isEntryPoint()) {
  process.exit(
    await runUpgrade(process.argv.slice(2), {
      cwd: process.cwd(),
      env: process.env,
      exec,
      log: (message) => console.log(message),
      error: (message) => console.error(message),
    }),
  );
}
