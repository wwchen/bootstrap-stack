#!/usr/bin/env node
// `stack-upgrade`: moves the app in the working directory onto this release of `@wwchen/stack`. Run as `pnpm dlx @wwchen/stack-upgrade@<version>` (Copier's task on `copier update`, or by hand), never installed in the app. It refuses unless the app has that version of the stack installed, then runs the suite move, 0.10's step, 0.11's, 0.12's, 0.13's, 0.14's and 0.17's, so an app on any release from 0.9 arrives in one run. Every edit is worked out, and every file it rewrites formatted, before any file is written; each edit is a no-op on an app already moved, and whatever it cannot rewrite is printed as `<file>:<line>: <what to do>`, with exit 0.
import { spawn } from "node:child_process";
import { appendFileSync, realpathSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { format, hasBiome, installedStackVersion, pnpm, sourceFiles } from "./app.ts";
import {
  AppFiles,
  type ExecOptions,
  type ExecResult,
  OWN_VERSION,
  type UpgradeDeps,
  UpgradeError,
} from "./context.ts";
import { biomeConfig, CONNECTIONS_PKG, DB, FE, INFRA, STACK } from "./modules.ts";
import {
  BIOME_CONFIG,
  BIOME_JSONC,
  DRIZZLE_CONFIG,
  FILES_RECORD,
  PACKAGE_JSON,
  STACK_CONFIG,
  WORKSPACE,
} from "./paths.ts";
import {
  ADDED,
  type AppFacts,
  BLOCK_FILE_COMMENTS,
  blockFileCommentEdit,
  CONNECTIONS_NAMES,
  type FileEdit,
  fileEdits as fileEdits0_10,
  importsConnections,
  namesConnectionsVariable,
} from "./release-0-10/index.ts";
import {
  dbImportsEdit,
  envByHand,
  fileEdits as fileEdits0_11,
  needsDb,
  ownedFiles,
  scriptsEdit,
  stackConfigStep,
} from "./release-0-11/index.ts";
import {
  ADDED as ADDED_0_12,
  biomeConfigEdit,
  cssImportsEdit,
  feImportsEdit,
  OWNED as OWNED_0_12,
} from "./release-0-12/index.ts";
import {
  addsConnections,
  connectionsEnvEdit,
  connectionsImportsEdit,
} from "./release-0-13/index.ts";
import { authTablesEdit, schemaAssumeEdit } from "./release-0-14/index.ts";
import { authConfigEdit, policyTodos } from "./release-0-17/index.ts";
import { relocate } from "./relocate.ts";
import {
  addPackages,
  dependsOn,
  moveImports,
  RELEASE_AGE_EXCLUDE,
  releaseAgeEdit,
  SUITE_PATTERN,
  suiteNeeds,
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

/** Where the lines to do by hand are also written, when set: the copier-update workflow lists them in the upgrade PR. */
export const TODO_FILE_VARIABLE = "STACK_UPGRADE_TODO_FILE";
const SOURCE = /\.(ts|tsx|mts)$/;
const STYLESHEET = /\.css$/;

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
  const pkgText = files.read(PACKAGE_JSON);
  if (pkgText === undefined)
    throw new UpgradeError(`stack-upgrade: no ${PACKAGE_JSON} in ${deps.cwd}`);
  if (hasConflictMarkers(pkgText)) {
    throw new UpgradeError(
      `${PACKAGE_JSON}: resolve the merge conflict, then run the upgrade again`,
    );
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
  // Every source file but stack.config.ts, which its own step reads; one with conflict markers is not parsed.
  const sources = (await sourceFiles(deps)).filter((path) => path !== STACK_CONFIG);
  const texts = new Map<string, string>();
  for (const path of sources) {
    const text = files.read(path) as string;
    if (!hasConflictMarkers(text)) texts.set(path, text);
  }

  // The packages the app needs, added before anything asks what it lists.
  const listedBefore = (name: string) => dependsOn(pkgText, name);
  const suite = suiteNeeds(ts, texts);
  const db = needsDb(ts, texts, {
    lists: (name) => listedBefore(name) || suite.includes(name),
    drizzleConfig: files.read(DRIZZLE_CONFIG) !== undefined,
  });
  // What the app has of connected accounts, in its files before any edit: only a file that names the old path or the variable is parsed.
  const connections = { referencesOldPath: false, namesKey: false };
  for (const [path, text] of texts) {
    if (!CONNECTIONS_NAMES.some((name) => text.includes(name))) continue;
    const sf = parse(ts, path, text);
    connections.referencesOldPath ||= importsConnections(ts, sf);
    connections.namesKey ||= namesConnectionsVariable(ts, sf);
  }
  const addsConnectionsPkg = addsConnections({
    ...connections,
    listedInfraBefore: listedBefore(INFRA),
  });
  // Without the database the package's `stack` entry refuses every command, Copier's tasks among them: refused here, before any file is written.
  if (addsConnectionsPkg && !listedBefore(DB) && !db) {
    throw new UpgradeError(
      `This app uses connected accounts (${CONNECTIONS_PKG}), which keep their tokens in the database: add ${DB} first, or drop the connected-accounts code, then run the upgrade again. Nothing was changed.`,
    );
  }
  const packages = addPackages(
    pkgText,
    [
      ...suite,
      ...ADDED,
      ...ADDED_0_12,
      ...(db ? [DB] : []),
      ...(addsConnectionsPkg ? [CONNECTIONS_PKG] : []),
    ],
    version,
  );
  const scripts = scriptsEdit(packages.text);
  files.write(PACKAGE_JSON, scripts.text);
  if (packages.added.length > 0) {
    lines.push(
      `${PACKAGE_JSON}: added ${packages.added.map((name) => `${name} ${packages.spec}`).join(", ")}`,
    );
  }
  if (scripts.rewritten.length > 0) {
    const names = scripts.rewritten.join(", ");
    lines.push(
      `${PACKAGE_JSON}: \`stack sync-blocks\` is \`stack sync\` in the ${scripts.rewritten.length === 1 ? "script" : "scripts"} ${names}`,
    );
  }
  const lists = (name: string) => dependsOn(scripts.text, name);

  // The files `stack sync` writes whole: recorded, and left to it, so no edit below touches them.
  const owned = ownedFiles((path) => files.read(path), lists, OWNED_0_12);
  if (owned.record !== undefined) files.write(FILES_RECORD, owned.record);
  if (owned.recorded.length > 0) {
    lines.push(listed(owned.recorded, `${FILES_RECORD}: recorded, for \`stack sync\` to write,`));
  }

  /** The lines to do by hand, in the order files are read (every TypeScript file, then every stylesheet); a file's are worded once its text is final. */
  const todoLines: (() => string[])[] = [];
  const facts: AppFacts = {
    dependsOn: lists,
    usesConnections: connections.referencesOldPath || connections.namesKey,
  };
  const authConfig = authConfigEdit(lists, (path) => files.read(path), owned.owned);
  const moved: string[] = [];
  const rewritten: string[] = [];
  for (const path of sources) {
    if (owned.owned.has(path)) continue;
    const text = texts.get(path);
    if (text === undefined) {
      todoLines.push(() => [`${path}: resolve the merge conflict, then run the upgrade again`]);
      continue;
    }
    const file = editFile(
      ts,
      path,
      text,
      [moveImports, dbImportsEdit, feImportsEdit, connectionsImportsEdit],
      [
        ...fileEdits0_10(facts, envByHand),
        ...fileEdits0_11(lists, path),
        connectionsEnvEdit(lists),
        schemaAssumeEdit,
        authTablesEdit,
        authConfig,
      ],
    );
    files.write(path, file.text);
    if (file.suite) moved.push(path);
    if (file.release) rewritten.push(path);
    if (file.todos.length > 0) {
      todoLines.push(() => sayTodos(ts, path, file, files.read(path) as string, changing));
    }
  }
  // The app's stylesheets: only their `@import` rules name a module.
  for (const path of await sourceFiles(deps, STYLESHEET)) {
    if (owned.owned.has(path)) continue;
    const text = files.read(path) as string;
    if (hasConflictMarkers(text)) {
      todoLines.push(() => [`${path}: resolve the merge conflict, then run the upgrade again`]);
      continue;
    }
    const css = cssImportsEdit(path, text);
    files.write(path, css.text);
    if (css.text !== text) moved.push(path);
    if (css.todos.length > 0) todoLines.push(() => css.todos);
  }
  if (moved.length > 0) lines.push(listed(moved, "imports moved to the suite's packages in"));

  const config = stackConfigStep(ts, (path) => files.read(path), lists);
  if (config.text !== undefined) files.write(STACK_CONFIG, config.text);
  if (config.said !== undefined) lines.push(config.said);
  // The Biome config Biome reads: `biome.jsonc` only where there is no `biome.json`.
  const biomeFile = [BIOME_CONFIG, BIOME_JSONC].find((path) => files.read(path) !== undefined);
  const biome =
    biomeFile === undefined ? {} : biomeConfigEdit(ts, biomeFile, files.read(biomeFile) as string);
  if (biomeFile !== undefined && biome.text !== undefined) {
    files.write(biomeFile, biome.text);
    lines.push(`${biomeFile}: extends ${biomeConfig(FE)} after the core's config`);
  }
  if (rewritten.length > 0) lines.push(listed(rewritten, `rewritten for ${STACK} ${version} in`));
  const reworded = BLOCK_FILE_COMMENTS.filter((comment) => {
    const text = files.read(comment.file);
    if (text === undefined) return false;
    files.write(comment.file, blockFileCommentEdit(text, comment));
    return files.changed(comment.file);
  }).map((comment) => comment.file);
  if (reworded.length > 0) {
    lines.push(listed(reworded, "the template's comment on the stack's blocks reworded in"));
  }
  // A `whileChanging` line is said on a run that changes the app at all: what it points at may be in a file no edit touched (a test mocking a module whose names moved in another file), and an app already moved hears nothing.
  const changing = files.paths().length > 0;

  // Formatted in memory, so the lines to do by hand are counted in the text as written.
  const unformatted: { path: string; reason: string[] }[] = [];
  if (hasBiome(deps.cwd)) {
    for (const path of files.paths().filter((p) => SOURCE.test(p) || p === biomeFile)) {
      const text = files.read(path);
      if (text === undefined) continue;
      const formatted = await format(deps, path, text);
      if ("reason" in formatted) unformatted.push({ path, reason: formatted.reason });
      else files.write(path, formatted.text);
    }
  }
  const todos = [
    ...todoLines.flatMap((say) => say()),
    ...config.todos,
    ...(biome.todo === undefined ? [] : [biome.todo]),
    ...owned.todos,
    ...policyTodos(ts, (path) => files.read(path), owned.owned),
  ];
  if (unformatted.length > 0) {
    // Files Biome failed on for one reason (a config it cannot read fails them all) share it.
    const byReason = new Map<string, string[]>();
    for (const { path, reason } of unformatted) {
      const key = reason.join("\n");
      byReason.set(key, [...(byReason.get(key) ?? []), path]);
    }
    todos.push(
      [
        `Biome could not format ${unformatted.map((u) => u.path).join(", ")}; run \`pnpm lint:fix\`.`,
        ...[...byReason].flatMap(([reason, paths]) => [
          `Biome said, of ${paths.join(", ")}:`,
          ...reason.split("\n").map((line) => `  ${line}`),
        ]),
      ].join("\n"),
    );
  }

  const workspace = files.read(WORKSPACE);
  if (workspace !== undefined && hasConflictMarkers(workspace)) {
    todos.push(`${WORKSPACE}: resolve the merge conflict, then run the upgrade again`);
  } else {
    // The pattern covers the upgrade too, for an app that also installs it. It is not what lets Copier's task run it: a hold set in pnpm-workspace.yaml never reaches `pnpm dlx`.
    const edit = releaseAgeEdit(workspace);
    if (edit.text !== undefined) files.write(WORKSPACE, edit.text);
    if (edit.added) {
      const instead = edit.replaced.length > 0 ? `, in place of ${edit.replaced.join(", ")}` : "";
      lines.push(
        `${WORKSPACE}: ${RELEASE_AGE_EXCLUDE} exempts every package of the stack by pattern, "${SUITE_PATTERN}"${instead}`,
      );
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
  if (todos.length > 0) reportTodos(todos, deps);

  // Every `stack` command loads the packages package.json lists: Copier's next tasks (`stack db:upgrade`, `stack sync`) fail unless the packages just added are installed. So the install runs here, before the upgrade exits, never after. A new exemption from the release-age hold takes an install too, to settle the lockfile.
  if (!written.includes(PACKAGE_JSON) && !written.includes(WORKSPACE)) return 0;
  // In CI pnpm defaults to a frozen lockfile, which the packages just added would fail.
  const { code } = await pnpm(deps, ["install", "--no-frozen-lockfile"], { inherit: true });
  if (code !== 0) deps.error("stack-upgrade: pnpm install failed; run it again in the app.");
  return code;
}

/** The heading the lines to do by hand go under, in the run's summary as in the upgrade PR. */
export const TODO_HEADING = "stack-upgrade left these to change by hand";

/**
 * Where the lines to do by hand go besides the log. The copier-update workflow sets `STACK_UPGRADE_TODO_FILE` and lists them in the PR. Every step of an Actions run, Copier's tasks included, inherits `GITHUB_STEP_SUMMARY`: the lines are appended there as a list, and with `GITHUB_ACTIONS=true` each is a warning annotation on its file and line, so a workflow from a release before that variable still shows them on the run's page.
 */
function reportTodos(todos: string[], deps: UpgradeDeps): void {
  const todoFile = deps.env[TODO_FILE_VARIABLE];
  if (todoFile) writeFileSync(todoFile, `${todos.join("\n")}\n`);
  const summary = deps.env.GITHUB_STEP_SUMMARY;
  if (summary) {
    try {
      appendFileSync(summary, todoSummary(todos));
    } catch (error) {
      // Every line is in the log above; on Actions the first ones are also annotations.
      deps.error(
        `stack-upgrade: could not add the lines to do by hand to the step summary (${summary}): ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
  if (deps.env.GITHUB_ACTIONS === "true") deps.log(todos.map(annotation).join("\n"));
}

/** The lines to do by hand as a Markdown list under a heading, worded as the upgrade PR words them: an indented line continues the item above it. */
export function todoSummary(todos: string[]): string {
  const items = todos
    .flatMap((todo) => todo.split("\n"))
    .map((line) => (line.startsWith(" ") ? line : `- ${line}`));
  return `### ${TODO_HEADING}\n\n${items.join("\n")}\n`;
}

/** A line to do by hand as a GitHub Actions warning annotation, on its file and line when it starts with them. */
export function annotation(todo: string): string {
  const at = /^([^\s:]+?)(?::(\d+))?: /.exec(todo);
  const props = at
    ? ` file=${property(at[1] as string)}${at[2] === undefined ? "" : `,line=${at[2]}`}`
    : "";
  return `::warning${props}::${data(at ? todo.slice(at[0].length) : todo)}`;
}

/** Escapes an annotation's message, as the Actions runner reads it. */
const data = (text: string) =>
  text.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A");
/** Escapes an annotation's property value. */
const property = (text: string) => data(text).replaceAll(":", "%3A").replaceAll(",", "%2C");

const listed = (paths: string[], what: string) =>
  [
    `${what} ${paths.length} ${paths.length === 1 ? "file" : "files"}:`,
    ...[...paths].sort().map((path) => `  ${path}`),
  ].join("\n");

/** One file as the edits leave it, before formatting: its text, which groups changed it, and what is left to do by hand, at positions in that text. */
export type EditedFile = { text: string; suite: boolean; release: boolean; todos: Todo[] };

/**
 * One file through the suite move's edits and then this release's, each on the text the one before left. A file that does not parse is left as it is and named when any edit would touch it or point at it; a rewrite that does not parse is dropped, the file left as it was and named.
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
    // A group changes the file when its text differs at its end: one edit may undo what another did.
    const before = text;
    for (const edit of edits) {
      const change = edit(ts, parse(ts, path, text), path);
      pending = [...pending, ...change.todos].map((todo) => ({
        ...todo,
        pos: mapPos(change.edits, todo.pos),
      }));
      text = applyEdits(text, change.edits);
    }
    changed[group] = text !== before;
  }
  const touched = text !== original;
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
        // Said when what pointed at it would be.
        whileChanging: !touched && pending.every((todo) => todo.whileChanging),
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

/**
 * A file's lines to do by hand, each counted where its position sits in `final`, the text as written (formatting may have moved it). Where it cannot be found for certain, the line before formatting is given and said to be one. `changing`: whether this run changes the app, which a `whileChanging` line is said only on.
 */
export function sayTodos(
  ts: Ts,
  path: string,
  file: EditedFile,
  final: string,
  changing: boolean,
): string[] {
  const todos = file.todos.filter((todo) => changing || !todo.whileChanging);
  if (final === file.text) return todos.map((todo) => todo.say(lineOf(final, todo.pos)));
  const before = parse(ts, path, file.text);
  const after = parse(ts, path, final);
  return todos
    .map((todo) => {
      const pos = relocate(ts, before, after, todo.pos);
      if (pos !== undefined)
        return { line: lineOf(final, pos), said: todo.say(lineOf(final, pos)) };
      const line = lineOf(file.text, todo.pos);
      return {
        line,
        said: `${todo.say(line)} (line ${line} is counted before Biome formatted the file; it may have moved)`,
      };
    })
    .sort((a, b) => a.line - b.line)
    .map(({ said }) => said);
}

/**
 * Runs a program with an argument array (never a shell), forwarding signals to an inherited child. With `input`, it is written to the child's stdin and the child's stderr is kept; a child that stops reading it (EPIPE) is a failure, its reason added to stderr.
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
        : [piped ? "pipe" : "ignore", "pipe", piped ? "pipe" : "inherit"],
    });
    let inputError: Error | undefined;
    child.stdin?.on("error", (error) => {
      inputError = error;
    });
    child.stdin?.end(options.input);
    let stdout = "";
    let stderr = "";
    child.stdout?.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr?.on("data", (chunk) => {
      stderr += chunk;
    });
    const forward = (signal: NodeJS.Signals) => () => child.kill(signal);
    const handlers = (["SIGINT", "SIGTERM"] as const).map((s) => [s, forward(s)] as const);
    if (options.inherit) for (const [s, h] of handlers) process.on(s, h);
    child.on("error", reject);
    child.on("close", (code, signal) => {
      for (const [s, h] of handlers) process.off(s, h);
      const exit = code ?? (signal ? 1 : 0);
      if (!inputError) resolve({ stdout, stderr, code: exit });
      else {
        const said = `${stderr}${stderr === "" || stderr.endsWith("\n") ? "" : "\n"}`;
        resolve({
          stdout,
          stderr: `${said}${command} did not read its input: ${inputError.message}\n`,
          code: exit || 1,
        });
      }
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
