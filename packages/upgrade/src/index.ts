#!/usr/bin/env node
// `stack-upgrade`: moves the app in the working directory onto this release of `@wwchen/stack`. Run as `pnpm dlx @wwchen/stack-upgrade@<version>` (Copier's task on `copier update`, or by hand), never installed in the app. It refuses unless the app has that version of the stack installed, then runs the suite move and this release's edits. Every edit is worked out, and every file it rewrites formatted, before any file is written; each edit is a no-op on an app already moved, and whatever it cannot rewrite is printed as `<file>:<line>: <what to do>`, with exit 0.
import { spawn } from "node:child_process";
import { realpathSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { format, hasBiome, installedStackVersion, sourceFiles } from "./app.ts";
import {
  AppFiles,
  type ExecOptions,
  type ExecResult,
  OWN_VERSION,
  type UpgradeDeps,
  UpgradeError,
} from "./context.ts";
import { CONNECTIONS, STACK, UPGRADE } from "./modules.ts";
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
  anchorAt,
  applyEdits,
  findAnchor,
  hasConflictMarkers,
  lineOf,
  mapPos,
  parse,
  syntaxError,
  type Todo,
  type Ts,
} from "./syntax.ts";

export type { UpgradeDeps };

/** Where the lines to do by hand are also written, when set: the copier-update workflow lists them in the upgrade PR. */
export const TODO_FILE_VARIABLE = "STACK_UPGRADE_TODO_FILE";
const SOURCE = /\.(ts|tsx|mts)$/;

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
  if (argv.length > 0) {
    throw new UpgradeError("usage: stack-upgrade (in the app's root, with no arguments)");
  }
  const version = OWN_VERSION;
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
        ? `Upgrade ${STACK} to ${version} first: it is not installed (run pnpm install).`
        : `Upgrade ${STACK} to ${version} first: ${installed} is installed.`,
    );
  }
  const ts = (await import("typescript")).default;

  const lines: string[] = [];
  const packages = addPackages(pkgText, [...SUITE, ...ADDED], version);
  files.write("package.json", packages.text);
  if (packages.added.length > 0) {
    lines.push(
      `package.json: added ${packages.added.map((name) => `${name} ${packages.spec}`).join(", ")}`,
    );
  }

  const texts = new Map<string, string>();
  /** The lines to do by hand, in file order; a file's are worded once its text is final. */
  const todoLines: (() => string[])[] = [];
  for (const path of await sourceFiles(deps)) {
    const text = files.read(path) as string;
    if (hasConflictMarkers(text)) {
      todoLines.push(() => [`${path}: resolve the merge conflict, then run the upgrade again`]);
    } else texts.set(path, text);
  }
  const facts: AppFacts = {
    dependsOn: (name) => dependsOn(packages.text, name),
    importsConnections: [...texts].some(
      ([path, text]) => text.includes(CONNECTIONS) && importsConnections(ts, parse(ts, path, text)),
    ),
  };
  const moved: string[] = [];
  const rewritten: string[] = [];
  for (const [path, text] of texts) {
    const file = editFile(ts, path, text, [moveImports], fileEdits(facts, path));
    files.write(path, file.text);
    if (file.suite) moved.push(path);
    if (file.release) rewritten.push(path);
    if (file.todos.length > 0) todoLines.push(() => sayTodos(ts, path, file, files.read(path)));
  }
  if (moved.length > 0) lines.push(listed(moved, "imports moved to the suite's packages in"));

  const config = stackConfig(ts, (path) => files.read(path), facts.dependsOn);
  if (config.text !== undefined) {
    files.write(STACK_CONFIG, config.text);
    lines.push(
      `${STACK_CONFIG}: written, composing ${config.composed.map((name) => `${name}()`).join(", ")}`,
    );
  }
  if (rewritten.length > 0) lines.push(listed(rewritten, `rewritten for ${STACK} ${version} in`));

  // Formatted in memory, so the lines to do by hand are counted in the text as written.
  const unformatted: string[] = [];
  if (hasBiome(deps.cwd)) {
    for (const path of files.paths().filter((path) => SOURCE.test(path))) {
      const formatted = await format(deps, path, files.read(path) as string);
      if (formatted === undefined) unformatted.push(path);
      else files.write(path, formatted);
    }
  }
  const todos = [...todoLines.flatMap((say) => say()), ...config.todos];
  if (unformatted.length > 0) {
    todos.push(`Biome could not format ${unformatted.join(", ")}; run \`pnpm lint:fix\`.`);
  }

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
  if (!written.includes("package.json") && !written.includes(WORKSPACE)) return 0;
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

/** One file as the edits leave it, before formatting: its text, which groups changed it, and what is left to do by hand, at positions in that text. */
export type EditedFile = { text: string; suite: boolean; release: boolean; todos: Todo[] };

/**
 * One file through the suite move's edits and then this release's, each on the text the one before left. A file that does not parse is left as it is and named when any edit would touch it; a rewrite that does not parse is dropped, the file left as it was and named. A `whileChanging` line is kept only when the file changes.
 */
export function editFile(
  ts: Ts,
  path: string,
  original: string,
  suite: FileEdit[],
  release: FileEdit[],
): EditedFile {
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
  const touched = text !== original;
  pending = pending.filter((todo) => touched || !todo.whileChanging);
  const left = (todo: Todo): EditedFile => ({
    text: original,
    suite: false,
    release: false,
    todos: [todo],
  });
  if (touched || pending.length > 0) {
    const broken = syntaxError(ts, parse(ts, path, original));
    if (broken) {
      return left({
        pos: broken.pos,
        say: (line) =>
          `${path}:${line}: does not parse (${broken.message}); fix it, then run the upgrade again`,
      });
    }
  }
  const rewriteBroken = touched ? syntaxError(ts, parse(ts, path, text)) : undefined;
  if (rewriteBroken) {
    return left({
      pos: 0,
      say: () =>
        `${path}: the upgrade's rewrite of it does not parse (${rewriteBroken.message}), so it is left as it was; make this release's changes to it by hand`,
    });
  }
  return { text, ...changed, todos: pending.sort((a, b) => a.pos - b.pos) };
}

/** A file's lines to do by hand, each counted where its node sits in `final`, the text as written (formatting may have moved it); at its line before formatting when the node cannot be found. */
function sayTodos(ts: Ts, path: string, file: EditedFile, final = file.text): string[] {
  if (final === file.text) return file.todos.map((todo) => todo.say(lineOf(final, todo.pos)));
  const before = parse(ts, path, file.text);
  const after = parse(ts, path, final);
  return file.todos
    .map((todo) => {
      const anchor = anchorAt(ts, before, todo.pos);
      const pos = anchor && findAnchor(ts, after, anchor);
      return { todo, line: pos === undefined ? lineOf(file.text, todo.pos) : lineOf(final, pos) };
    })
    .sort((a, b) => a.line - b.line)
    .map(({ todo, line }) => todo.say(line));
}

/**
 * Runs a program with an argument array (never a shell), forwarding signals to an inherited child and writing `input` to its stdin.
 */
export function exec(
  command: string,
  args: string[],
  options: ExecOptions = {},
): Promise<ExecResult> {
  return new Promise((resolve, reject) => {
    const piped = options.input !== undefined;
    const child = spawn(command, args, {
      stdio: options.inherit
        ? "inherit"
        : [piped ? "pipe" : "ignore", "pipe", piped ? "ignore" : "inherit"],
    });
    child.stdin?.end(options.input);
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
