// `stack migrate-suite [--expect <version>]` — moves an app onto the suite's packages, as the installed stack knows them: adds the `@wwchen/stack-*` packages to package.json and to pnpm-workspace.yaml's release-age exemptions, moves imports of the stack's old paths to them, and exports and passes the auth package's `rate_limit` table where the schema and auth file have the template's shape. Copier runs it after `pnpm install`; it changes nothing on an app already moved.
//
// Imports are found with the TypeScript compiler API, never by searching text: a comment or a string that names an old path stays as it is. Every change is worked out before any file is written.
//
// It exits non-zero, after making every change it can, when the auth provider would get the `rate_limit` table from `authTables()` while the schema does not export it: drizzle-kit would never create the table and every sign-in would answer `unavailable`, so the upgrade must fail where someone sees it.
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import type * as TS from "typescript";
import { type Cli, CliError, STACK_PACKAGE } from "./context.ts";

type Ts = typeof TS;
type Edit = { start: number; end: number; text: string };

const AUTH = "@wwchen/stack-auth";
const NOTIFY = "@wwchen/stack-notify";
const MAIL = "@wwchen/stack/mail";
/** Each old path and the specifier that replaces it. A Map, so no string matches an inherited property name. */
const MOVED = new Map<string, string>([
  ["@wwchen/stack/auth", AUTH],
  ["@wwchen/stack/auth/better-auth", `${AUTH}/better-auth`],
  ["@wwchen/stack/auth/proxy", `${AUTH}/proxy`],
  [MAIL, NOTIFY],
]);
/** Vitest's calls whose first argument is a module specifier: a mock left on an old path stops applying once the code imports the new one. */
const VI_MODULE_CALLS = new Set([
  "mock",
  "doMock",
  "unmock",
  "doUnmock",
  "importActual",
  "importMock",
]);
/** The one name `@wwchen/stack/mail` exports that lives in auth, not notify. */
const MAGIC = "waitForMagicLink";
const BETTER_AUTH = new Set(["@wwchen/stack/auth/better-auth", `${AUTH}/better-auth`]);

const SCHEMA = "src/db/schema.ts";
const AUTH_FILE = "src/lib/auth.ts";
const SCHEMA_IMPORT = "../db/schema.ts";
const TEMPLATE_TABLES = ["account", "appUser", "session", "verification"];
const RATE_LIMIT = "rateLimit";

const STACK_PACKAGE_NAME = "@wwchen/stack";
const WORKSPACE = "pnpm-workspace.yaml";
const RELEASE_AGE_EXCLUDE = "minimumReleaseAgeExclude";

export async function migrateSuite(cli: Cli, args: string[]): Promise<number> {
  const expected = parseArgs(args);
  if (expected !== undefined && expected !== "workspace:*" && expected !== STACK_PACKAGE.version) {
    throw new CliError(
      `Upgrade @wwchen/stack to ${expected} first: ${STACK_PACKAGE.version} is installed.`,
    );
  }
  const ts = await loadTypeScript();
  const pkgPath = join(cli.cwd, "package.json");
  if (!existsSync(pkgPath)) throw new CliError(`migrate-suite: no package.json in ${cli.cwd}`);

  const pkgText = readFileSync(pkgPath, "utf8");
  const packages = addPackages(pkgText);
  const writes = new Map<string, string>();
  const notes: string[] = [];
  for (const path of await sourceFiles(cli)) {
    const text = readFileSync(join(cli.cwd, path), "utf8");
    const moved = moveImports(ts, path, text);
    notes.push(...moved.notes);
    if (moved.text !== text) writes.set(path, moved.text);
  }
  const moved = [...writes.keys()];
  const current = (path: string): string | undefined =>
    writes.get(path) ??
    (existsSync(join(cli.cwd, path)) ? readFileSync(join(cli.cwd, path), "utf8") : undefined);
  const tables = rateLimitEdits(ts, current(SCHEMA), current(AUTH_FILE), new Set(moved));
  for (const [path, text] of Object.entries(tables.writes)) writes.set(path, text);
  const workspacePath = join(cli.cwd, WORKSPACE);
  const workspace = releaseAgeEdit(
    existsSync(workspacePath) ? readFileSync(workspacePath, "utf8") : undefined,
    suitePackages(packages.text),
  );

  if (packages.added.length > 0) writeFileSync(pkgPath, packages.text);
  if (workspace.text !== undefined) writeFileSync(workspacePath, workspace.text);
  for (const [path, text] of writes) writeFileSync(join(cli.cwd, path), text);
  const sorted = await sortImports(cli, [...writes.keys()]);

  const lines: string[] = [];
  if (packages.added.length > 0) {
    lines.push(
      `package.json: added ${packages.added.map((name) => `${name} ${packages.spec}`).join(", ")}`,
    );
  }
  if (workspace.added.length > 0) {
    lines.push(`${WORKSPACE}: ${RELEASE_AGE_EXCLUDE} now lists ${workspace.added.join(", ")}`);
  }
  lines.push(...workspace.manual);
  if (moved.length > 0) {
    lines.push(
      `imports moved to the suite's packages in ${moved.length} ${moved.length === 1 ? "file" : "files"}:`,
      ...moved.sort().map((path) => `  ${path}`),
    );
  }
  lines.push(...tables.done, ...tables.manual, ...notes);
  if (!sorted) {
    lines.push("Biome could not sort the imports of the files above; run `pnpm lint:fix`.");
  }
  if (lines.length === 0) {
    cli.log("migrate-suite: nothing to change");
    return 0;
  }
  cli.log(
    lines.map((line) => (line.startsWith("  ") ? line : `migrate-suite: ${line}`)).join("\n"),
  );
  let code = 0;
  // A new package, or a new exemption from the release-age hold, takes an install to settle the lockfile.
  if (packages.added.length > 0 || workspace.text !== undefined) {
    // In CI pnpm defaults to a frozen lockfile, which the packages just added would fail.
    ({ code } = await cli.exec("pnpm", ["--dir", cli.cwd, "install", "--no-frozen-lockfile"], {
      inherit: true,
    }));
    if (code !== 0) cli.error("migrate-suite: pnpm install failed; run it again in the app.");
  }
  if (tables.refusal === undefined) return code;
  cli.error(`migrate-suite: ${tables.refusal}`);
  return code === 0 ? 1 : code;
}

function parseArgs(args: string[]): string | undefined {
  if (args.length === 0) return undefined;
  if (args.length === 2 && args[0] === "--expect" && args[1]) return args[1];
  throw new CliError("usage: stack migrate-suite [--expect <version>]");
}

/** TypeScript is a peer, loaded only here, so the other commands run without it. */
async function loadTypeScript(): Promise<Ts> {
  try {
    return (await import("typescript")).default;
  } catch {
    throw new CliError("migrate-suite needs typescript, a peer of @wwchen/stack: install it.");
  }
}

/**
 * The app's package.json with every suite package the installed stack depends on, sorted in among `dependencies`; nothing else moves. Each is added at the stack's version, or at the app's own `workspace:` spec for the stack when it takes the stack from its workspace.
 */
function addPackages(text: string): { text: string; added: string[]; spec: string } {
  const pkg = JSON.parse(text) as Record<string, unknown>;
  const sections = [
    "dependencies",
    "devDependencies",
    "peerDependencies",
    "optionalDependencies",
  ].map((s) => (pkg[s] as Record<string, string> | undefined) ?? {});
  const has = (name: string) => sections.some((section) => Object.hasOwn(section, name));
  const stackSpec = sections.map((section) => section["@wwchen/stack"]).find(Boolean);
  const spec = stackSpec?.startsWith("workspace:") ? stackSpec : STACK_PACKAGE.version;
  const added = Object.keys(STACK_PACKAGE.dependencies)
    .filter((name) => name.startsWith("@wwchen/stack-") && !has(name))
    .sort();
  if (added.length === 0) return { text, added, spec };
  const entries = Object.entries((pkg.dependencies as Record<string, string> | undefined) ?? {});
  for (const name of added) {
    const at = entries.findIndex(([existing]) => existing > name);
    entries.splice(at === -1 ? entries.length : at, 0, [name, spec]);
  }
  pkg.dependencies = Object.fromEntries(entries);
  return { text: `${JSON.stringify(pkg, null, 2)}\n`, added, spec };
}

/** `@wwchen/stack` and every `@wwchen/stack-*` package the app's package.json names, sorted. */
function suitePackages(pkgText: string): string[] {
  const pkg = JSON.parse(pkgText) as Record<string, unknown>;
  const names = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"]
    .flatMap((s) => Object.keys((pkg[s] as Record<string, string> | undefined) ?? {}))
    .filter((name) => name === STACK_PACKAGE_NAME || name.startsWith(`${STACK_PACKAGE_NAME}-`));
  return [...new Set(names)].sort();
}

type WorkspaceEdit = { text?: string; added: string[]; manual: string[] };

/** A YAML list item's or flow element's scalar: its value and the quote it is written with. */
type Scalar = { value: string; quote: string };

/** A single-line scalar and an optional comment after it; undefined for anything else (an anchor, an alias, a nested collection). */
function readScalar(raw: string): Scalar | undefined {
  const text = raw.trim();
  const double = /^"((?:[^"\\]|\\.)*)"\s*(?:#.*)?$/.exec(text);
  if (double) return { value: double[1] as string, quote: '"' };
  const single = /^'((?:[^']|'')*)'\s*(?:#.*)?$/.exec(text);
  if (single) return { value: (single[1] as string).replace(/''/g, "'"), quote: "'" };
  const plain = /^([^\s#&*!|>[\]{},'"%@`-][^#]*?|-[^\s#][^#]*?)(?:\s+#.*)?$/.exec(text);
  return plain ? { value: plain[1] as string, quote: "" } : undefined;
}

/** Whether an exemption names a package: exactly, or by a `*` pattern (`@scope/*`). */
const exempts = (entry: string, name: string) =>
  entry === name ||
  (entry.includes("*") &&
    new RegExp(`^${entry.split("*").map(escapeRegExp).join(".*")}$`).test(name));

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * pnpm-workspace.yaml with every suite package in `minimumReleaseAgeExclude`, so an upgrade installs a release on the day it ships: missing names go in after the list's last `@wwchen/` entry (or its end), quoted and indented as its items are. Where only `minimumReleaseAge` is set, the key is added after it. Nothing where neither key is set (no name is exempt from the hold), the hold is off, or there is no file; the names to add when the key holds something else.
 */
function releaseAgeEdit(text: string | undefined, names: string[]): WorkspaceEdit {
  const none: WorkspaceEdit = { added: [], manual: [] };
  if (text === undefined || names.length === 0) return none;
  const lines = text.split("\n");
  const quoted = (name: string, quote: string) => `${quote || '"'}${name}${quote || '"'}`;
  const keyAt = lines.findIndex((line) => line.startsWith(`${RELEASE_AGE_EXCLUDE}:`));

  if (keyAt === -1) {
    const ageAt = lines.findIndex((line) => /^minimumReleaseAge\s*:/.test(line));
    const age = ageAt === -1 ? undefined : (lines[ageAt] as string).replace(/^[^:]*:|#.*$/g, "");
    if (age === undefined || /^\s*0*\s*$/.test(age)) return none;
    const block = [`${RELEASE_AGE_EXCLUDE}:`, ...names.map((name) => `  - ${quoted(name, '"')}`)];
    lines.splice(ageAt + 1, 0, ...block);
    return { text: lines.join("\n"), added: names, manual: [] };
  }

  const unreadable: WorkspaceEdit = {
    added: [],
    manual: [
      `${WORKSPACE}'s ${RELEASE_AGE_EXCLUDE} is not a list migrate-suite can read; add these to it by hand, or a release of them is held for a day:`,
      ...names.map((name) => `  - ${quoted(name, '"')}`),
    ],
  };
  const keyLine = lines[keyAt] as string;
  const rest = keyLine.slice(RELEASE_AGE_EXCLUDE.length + 1);
  const missingFrom = (entries: Scalar[]) =>
    names.filter((name) => !entries.some((entry) => exempts(entry.value, name)));
  /** Where the new names go: after the last `@wwchen/` entry, else after the last entry. */
  const insertAfter = (entries: Scalar[]) => {
    const at = entries.findLastIndex((entry) => entry.value.startsWith("@wwchen/"));
    return at === -1 ? entries.length - 1 : at;
  };

  // A flow list on the key's line: `[a, "b"]`.
  const flow = /^(\s*\[)(.*)\](\s*(?:#.*)?)$/.exec(rest);
  if (flow) {
    const inner = flow[2] as string;
    const pieces = inner.trim() === "" ? [] : inner.split(",");
    const entries = pieces.map(readScalar);
    if (entries.some((entry) => entry === undefined)) return unreadable;
    const read = entries as Scalar[];
    const missing = missingFrom(read);
    if (missing.length === 0) return none;
    const quote = read.at(-1)?.quote ?? '"';
    const list = missing.map((name) => quoted(name, quote)).join(", ");
    let rewritten: string;
    if (pieces.length === 0) {
      rewritten = list;
    } else {
      const after = insertAfter(read);
      const end = pieces
        .slice(0, after + 1)
        .join(",")
        .trimEnd().length;
      rewritten = `${inner.slice(0, end)}, ${list}${inner.slice(end)}`;
    }
    lines[keyAt] = `${RELEASE_AGE_EXCLUDE}:${flow[1]}${rewritten}]${flow[3]}`;
    return { text: lines.join("\n"), added: missing, manual: [] };
  }
  if (!/^\s*(#.*)?$/.test(rest)) return unreadable;

  // A block list under the key: `- item` lines, with blank and comment lines among them.
  const items: { at: number; indent: string; scalar: Scalar }[] = [];
  for (let at = keyAt + 1; at < lines.length; at++) {
    const line = lines[at] as string;
    if (/^\s*(#.*)?$/.test(line)) continue;
    const item = /^(\s*)-\s+(.*)$/.exec(line);
    if (!item) {
      // An indented line that is not an item belongs to the value: something this cannot read.
      if (/^\s/.test(line)) return unreadable;
      break;
    }
    const scalar = readScalar(item[2] as string);
    if (!scalar || (items[0] && items[0].indent !== item[1])) return unreadable;
    items.push({ at, indent: item[1] as string, scalar });
  }
  const read = items.map((item) => item.scalar);
  const missing = missingFrom(read);
  if (missing.length === 0) return none;
  const last = items[insertAfter(read)];
  const indent = last?.indent ?? "  ";
  const quote = items.at(-1)?.scalar.quote ?? '"';
  lines.splice(
    (last?.at ?? keyAt) + 1,
    0,
    ...missing.map((name) => `${indent}- ${quoted(name, quote)}`),
  );
  return { text: lines.join("\n"), added: missing, manual: [] };
}

/**
 * Sorts the imports of the files just rewritten with the app's own Biome, its formatter and linter off: a moved specifier can sort differently (`@wwchen/stack/ui` before `@wwchen/stack-auth`), and the app's lint checks the order. Skipped when the app has no Biome; false when Biome failed.
 */
async function sortImports(cli: Cli, paths: string[]): Promise<boolean> {
  if (paths.length === 0) return true;
  if (!existsSync(join(cli.cwd, "node_modules", "@biomejs", "biome", "package.json"))) return true;
  const { code } = await cli.exec("pnpm", [
    "--dir",
    cli.cwd,
    "exec",
    "biome",
    "check",
    "--write",
    "--formatter-enabled=false",
    "--linter-enabled=false",
    "--no-errors-on-unmatched",
    "--files-ignore-unknown=true",
    ...paths.sort().map((path) => join(cli.cwd, path)),
  ]);
  return code === 0;
}

const SOURCE = /\.(ts|tsx|mts)$/;
const SKIPPED_DIRS = new Set(["node_modules", ".next", "dist"]);

/** The app's TypeScript files, relative to its root: those git tracks, or, outside a repository, every one outside dependencies and build output. */
async function sourceFiles(cli: Cli): Promise<string[]> {
  const isSource = (path: string) =>
    SOURCE.test(path) &&
    !path.split("/").includes("node_modules") &&
    existsSync(join(cli.cwd, path));
  if (!insideGit(cli.cwd)) return walk(cli.cwd).filter(isSource);
  const { stdout, code } = await cli.exec("git", ["-C", cli.cwd, "ls-files", "-z"]);
  if (code !== 0) throw new CliError(`migrate-suite: git ls-files failed in ${cli.cwd}`);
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

function parse(ts: Ts, path: string, text: string): TS.SourceFile {
  const kind = path.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  return ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, kind);
}

function applyEdits(text: string, edits: Edit[]): string {
  let out = text;
  for (const edit of [...edits].sort((a, b) => b.start - a.start)) {
    out = out.slice(0, edit.start) + edit.text + out.slice(edit.end);
  }
  return out;
}

const newlines = (text: string) => text.split("\n").length - 1;

/** An edit made against the whole file, moved to apply to the slice of it that starts at `offset`. */
const within = (edit: Edit, offset: number): Edit => ({
  ...edit,
  start: edit.start - offset,
  end: edit.end - offset,
});

/** A statement's text with `edits` applied, for a line to print. */
const statementWith = (sf: TS.SourceFile, node: TS.Node, edits: Edit[]) => {
  const start = node.getStart(sf);
  return applyEdits(
    sf.text.slice(start, node.end),
    edits.map((edit) => within(edit, start)),
  );
};

/** Moves every import and export specifier (static, dynamic, `import type`, `import x = require`) off the old paths. Comments and other strings are never changed; a string that is exactly an old path is pointed out. */
function moveImports(ts: Ts, path: string, text: string): { text: string; notes: string[] } {
  const sf = parse(ts, path, text);
  const edits: Edit[] = [];
  const specifiers = new Set<TS.Node>();
  const pending: { pos: number; note: (line: number) => string }[] = [];
  let usesMagic: boolean | undefined;
  const mentionsMagic = () => {
    usesMagic ??= hasIdentifier(ts, sf, MAGIC);
    return usesMagic;
  };
  const replace = (literal: TS.StringLiteralLike, to: string) =>
    edits.push({ start: literal.getStart(sf) + 1, end: literal.end - 1, text: to });
  /** A specifier that brings in the module whole (namespace, dynamic, `require`, type query). */
  const whole = (literal: TS.StringLiteralLike) => {
    const to = MOVED.get(literal.text);
    if (!to) return;
    if (literal.text === MAIL && mentionsMagic()) {
      pending.push({
        pos: literal.getStart(sf),
        note: (line) =>
          `${path}:${line}: "${MAIL}" is imported whole and the file uses ${MAGIC}; left as is. Import ${MAGIC} from "${AUTH}" and the rest from "${NOTIFY}".`,
      });
      return;
    }
    replace(literal, to);
  };

  const visit = (node: TS.Node): void => {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      specifiers.add(node.moduleSpecifier);
      const literal = node.moduleSpecifier;
      if (literal.text !== MAIL) {
        const to = MOVED.get(literal.text);
        if (to) replace(literal, to);
      } else {
        const split = splitMail(ts, sf, node);
        if (split === "whole") whole(literal);
        else edits.push(split);
      }
    } else if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference) &&
      ts.isStringLiteralLike(node.moduleReference.expression)
    ) {
      specifiers.add(node.moduleReference.expression);
      whole(node.moduleReference.expression);
    } else if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments[0] &&
      ts.isStringLiteralLike(node.arguments[0])
    ) {
      specifiers.add(node.arguments[0]);
      whole(node.arguments[0]);
    } else if (
      ts.isImportTypeNode(node) &&
      ts.isLiteralTypeNode(node.argument) &&
      ts.isStringLiteral(node.argument.literal)
    ) {
      specifiers.add(node.argument.literal);
      whole(node.argument.literal);
    } else if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      ts.isIdentifier(node.expression.expression) &&
      node.expression.expression.text === "vi" &&
      VI_MODULE_CALLS.has(node.expression.name.text) &&
      node.arguments[0] &&
      ts.isStringLiteralLike(node.arguments[0])
    ) {
      specifiers.add(node.arguments[0]);
      whole(node.arguments[0]);
    } else if (ts.isStringLiteralLike(node) && !specifiers.has(node) && MOVED.has(node.text)) {
      const { text: name } = node;
      pending.push({
        pos: node.getStart(sf),
        note: (line) =>
          `${path}:${line}: a string names "${name}" outside an import; if it names the module, change it to "${MOVED.get(name)}"`,
      });
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);

  // A note's line is counted in the file as rewritten.
  const lineAfterEdits = (pos: number) =>
    sf.getLineAndCharacterOfPosition(pos).line +
    1 +
    edits
      .filter((edit) => edit.end <= pos)
      .reduce(
        (sum, edit) => sum + newlines(edit.text) - newlines(text.slice(edit.start, edit.end)),
        0,
      );
  const notes = pending
    .sort((a, b) => a.pos - b.pos)
    .map(({ pos, note }) => note(lineAfterEdits(pos)));
  return { text: applyEdits(text, edits), notes };
}

function hasIdentifier(ts: Ts, sf: TS.SourceFile, name: string): boolean {
  const visit = (node: TS.Node): boolean =>
    (ts.isIdentifier(node) && node.text === name) || (ts.forEachChild(node, visit) ?? false);
  return visit(sf);
}

/**
 * An import or export of `@wwchen/stack/mail` as one edit: `waitForMagicLink` from auth, the rest from notify, split in two declarations when it names both. `"whole"` for a namespace import or export, which names nothing.
 */
function splitMail(
  ts: Ts,
  sf: TS.SourceFile,
  decl: TS.ImportDeclaration | TS.ExportDeclaration,
): Edit | "whole" {
  const literal = decl.moduleSpecifier as TS.StringLiteral;
  const start = decl.getStart(sf);
  const original = sf.text.slice(start, decl.end);
  const at = (node: TS.Node) => node.getStart(sf) - start;
  const specifier = (to: string): Edit => ({
    start: at(literal) + 1,
    end: literal.end - start - 1,
    text: to,
  });
  const indent = sf.text.slice(sf.text.lastIndexOf("\n", start - 1) + 1, start);
  const whole = (to: string): Edit => ({
    start,
    end: decl.end,
    text: applyEdits(original, [specifier(to)]),
  });

  let named: TS.NamedImports | TS.NamedExports | undefined;
  let defaultName: TS.Identifier | undefined;
  if (ts.isImportDeclaration(decl)) {
    const clause = decl.importClause;
    if (!clause) return whole(NOTIFY);
    if (clause.namedBindings && ts.isNamespaceImport(clause.namedBindings)) return "whole";
    named = clause.namedBindings;
    defaultName = clause.name;
  } else if (!decl.exportClause) {
    // `export *` re-exports every name mail did: notify's, and waitForMagicLink from auth.
    const magic = applyEdits(original, [
      {
        start: 0,
        end: at(literal),
        text: `export ${decl.isTypeOnly ? "type " : ""}{ ${MAGIC} } from `,
      },
      specifier(AUTH),
    ]);
    return {
      start,
      end: decl.end,
      text: `${magic}\n${indent}${applyEdits(original, [specifier(NOTIFY)])}`,
    };
  } else if (ts.isNamespaceExport(decl.exportClause)) {
    return "whole";
  } else {
    named = decl.exportClause;
  }

  const elements: (TS.ImportSpecifier | TS.ExportSpecifier)[] = [...(named?.elements ?? [])];
  const magic = elements.filter((e) => (e.propertyName ?? e.name).text === MAGIC);
  const rest = elements.filter((e) => !magic.includes(e));
  if (magic.length === 0) return whole(NOTIFY);
  if (!named || (rest.length === 0 && !defaultName)) return whole(AUTH);
  // The names between the braces, first to last.
  const names = {
    start: at(elements[0] as TS.Node),
    end: (elements.at(-1) as TS.Node).end - start,
  };
  const list = (picked: TS.Node[]) => picked.map((e) => e.getText(sf)).join(", ");
  const authPart = applyEdits(original, [
    // `import x, { waitForMagicLink }` keeps the default import with the rest.
    ...(defaultName ? [{ start: at(defaultName), end: at(named), text: "" }] : []),
    { ...names, text: list(magic) },
    specifier(AUTH),
  ]);
  const notifyPart = applyEdits(original, [{ ...names, text: list(rest) }, specifier(NOTIFY)]);
  return { start, end: decl.end, text: `${authPart}\n${indent}${notifyPart}` };
}

type TableEdits = {
  writes: Record<string, string>;
  done: string[];
  manual: string[];
  /** Why the app cannot ship as it is: its provider gets a table the schema never creates. */
  refusal?: string;
};

/**
 * Adds `rateLimit` to the schema's `authTables()` export and to auth's `tables` and its import, each only when it has exactly the template's shape; otherwise the file is left as it is and the lines to write are given. Auth is edited only once the schema exports the table. A refusal when auth hands the provider an `authTables()` result, which carries the table, and the schema will not export it.
 */
function rateLimitEdits(
  ts: Ts,
  schemaText: string | undefined,
  authText: string | undefined,
  moved: Set<string>,
): TableEdits {
  const result: TableEdits = { writes: {}, done: [], manual: [] };
  const heldBack = (path: string) =>
    `rateLimit is not added to it${moved.has(path) ? " (only its imports were moved)" : ""}`;
  if (schemaText === undefined) return result;
  const schema = schemaEdit(ts, schemaText);
  if (schema.kind === "edit") {
    result.writes[SCHEMA] = schema.text;
    result.done.push(`${SCHEMA}: exports rateLimit`);
  } else if (schema.kind === "manual") {
    result.manual.push(
      `${SCHEMA} does not have the template's shape, so ${heldBack(SCHEMA)}. Export the rate_limit table by hand, ${schema.replace ? "so this line reads" : "adding this line"}:`,
      ...schema.lines.map((line) => `  ${line}`),
    );
  }
  if (authText === undefined) return result;
  const auth = authEdit(ts, authText);
  if (auth.kind === "has") return result;
  if (auth.kind === "carries") {
    if (schema.kind === "manual") {
      result.refusal = `${AUTH_FILE} gives betterAuthProvider the rate_limit table from authTables(), and ${SCHEMA} does not export it: every sign-in would answer \`unavailable\` until the table is exported and migrated. Make ${SCHEMA} read as printed above, run this command again, then \`pnpm exec stack db:upgrade\` and \`pnpm exec stack sync-blocks\`, and commit the migration with the rest. As a Copier task, this stopped \`copier update\` before it put back the app's own changes to the template's files, so commit nothing from this run: discard it (\`git reset --hard && git clean -fd\`), run \`copier update\` again with \`--skip-tasks\`, then \`pnpm install\` and the steps above.`;
    }
    return result;
  }
  if (auth.kind === "edit" && schema.kind !== "manual") {
    result.writes[AUTH_FILE] = auth.text;
    result.done.push(`${AUTH_FILE}: passes rateLimit to betterAuthProvider`);
    return result;
  }
  result.manual.push(
    auth.kind === "edit"
      ? `${AUTH_FILE} gets no rateLimit until ${SCHEMA} exports it${moved.has(AUTH_FILE) ? " (only its imports were moved)" : ""}. Then make these lines read:`
      : `${AUTH_FILE} does not have the template's shape, so ${heldBack(AUTH_FILE)}. Pass the rate_limit table to betterAuthProvider by hand, so these lines read:`,
    ...auth.lines.map((line) => `  ${line}`),
  );
  return result;
}

type FileEdit =
  | { kind: "has" }
  /** Auth's tables are an `authTables()` result, whole or spread, so they hold `rateLimit` whatever the schema exports. */
  | { kind: "carries" }
  | { kind: "edit"; text: string; lines: string[] }
  | { kind: "manual"; lines: string[]; replace: boolean };

/** The name a file binds an export of the better-auth entry to, if it imports it. */
function importedFromBetterAuth(ts: Ts, sf: TS.SourceFile, name: string): string | undefined {
  for (const statement of sf.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier))
      continue;
    if (!BETTER_AUTH.has(statement.moduleSpecifier.text)) continue;
    const bindings = statement.importClause?.namedBindings;
    if (!bindings || !ts.isNamedImports(bindings)) continue;
    const element = bindings.elements.find((e) => (e.propertyName ?? e.name).text === name);
    if (element) return element.name.text;
  }
  return undefined;
}

/** Names the file's top level binds, and those it exports. */
function topLevel(ts: Ts, sf: TS.SourceFile): { bound: Set<string>; exported: Set<string> } {
  const bound = new Set<string>();
  const exported = new Set<string>();
  const bind = (name: TS.BindingName, isExported: boolean) => {
    if (ts.isIdentifier(name)) {
      bound.add(name.text);
      if (isExported) exported.add(name.text);
    } else {
      for (const element of name.elements) {
        if (!ts.isOmittedExpression(element)) bind(element.name, isExported);
      }
    }
  };
  for (const statement of sf.statements) {
    const isExported =
      ts.canHaveModifiers(statement) &&
      (ts.getModifiers(statement) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
    if (ts.isImportDeclaration(statement)) {
      const clause = statement.importClause;
      if (clause?.name) bound.add(clause.name.text);
      const bindings = clause?.namedBindings;
      if (bindings && ts.isNamespaceImport(bindings)) bound.add(bindings.name.text);
      if (bindings && ts.isNamedImports(bindings)) {
        for (const element of bindings.elements) bound.add(element.name.text);
      }
    } else if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        bind(declaration.name, isExported);
      }
    } else if (
      (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) &&
      statement.name
    ) {
      bind(statement.name, isExported);
    } else if (
      ts.isExportDeclaration(statement) &&
      statement.exportClause &&
      ts.isNamedExports(statement.exportClause)
    ) {
      for (const element of statement.exportClause.elements) exported.add(element.name.text);
    }
  }
  return { bound, exported };
}

/** `, rateLimit` after the last element of a list. */
const appendTo = (list: TS.NodeArray<TS.Node>): Edit => {
  const last = list[list.length - 1] as TS.Node;
  return { start: last.end, end: last.end, text: `, ${RATE_LIMIT}` };
};

const isTemplateNames = (names: string[]) =>
  names.length === TEMPLATE_TABLES.length &&
  [...names].sort().every((name, i) => name === TEMPLATE_TABLES[i]);

function schemaEdit(ts: Ts, text: string): FileEdit {
  const sf = parse(ts, SCHEMA, text);
  const { bound, exported } = topLevel(ts, sf);
  if (exported.has(RATE_LIMIT)) return { kind: "has" };
  const local = importedFromBetterAuth(ts, sf, "authTables");
  // Each `export const { … } = authTables(…)`.
  const exports = sf.statements.flatMap((statement) => {
    if (!ts.isVariableStatement(statement)) return [];
    const declaration = statement.declarationList.declarations[0];
    const isExportedConst =
      (ts.getModifiers(statement) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword) &&
      (statement.declarationList.flags & ts.NodeFlags.Const) !== 0 &&
      statement.declarationList.declarations.length === 1;
    if (
      !isExportedConst ||
      !declaration ||
      !ts.isObjectBindingPattern(declaration.name) ||
      !declaration.initializer ||
      !ts.isCallExpression(declaration.initializer) ||
      !ts.isIdentifier(declaration.initializer.expression) ||
      declaration.initializer.expression.text !== local
    ) {
      return [];
    }
    return [{ statement, pattern: declaration.name }];
  });
  const only = exports.length === 1 ? exports[0] : undefined;
  if (only && !bound.has(RATE_LIMIT)) {
    const { elements } = only.pattern;
    const plain = elements.every(
      (e) => !e.dotDotDotToken && !e.propertyName && !e.initializer && ts.isIdentifier(e.name),
    );
    if (plain && isTemplateNames(elements.map((e) => (e.name as TS.Identifier).text))) {
      return { kind: "edit", text: applyEdits(text, [appendTo(elements)]), lines: [] };
    }
  }
  if (only && only.pattern.elements.length > 0) {
    const line = statementWith(sf, only.statement, [appendTo(only.pattern.elements)]);
    return { kind: "manual", lines: [line], replace: true };
  }
  return {
    kind: "manual",
    lines: [
      ...(local ? [] : [`import { authTables } from "${AUTH}/better-auth";`]),
      `export const { ${RATE_LIMIT} } = ${local ?? "authTables"}();`,
    ],
    replace: false,
  };
}

function authEdit(ts: Ts, text: string): FileEdit {
  const sf = parse(ts, AUTH_FILE, text);
  const provider = importedFromBetterAuth(ts, sf, "betterAuthProvider");
  const tablesFn = importedFromBetterAuth(ts, sf, "authTables");
  const calls: TS.CallExpression[] = [];
  const visit = (node: TS.Node): void => {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === provider
    ) {
      calls.push(node);
    }
    ts.forEachChild(node, visit);
  };
  if (provider) visit(sf);

  const options = calls.length === 1 ? calls[0]?.arguments[0] : undefined;
  const tablesProps =
    options && ts.isObjectLiteralExpression(options)
      ? options.properties.filter(
          (p) => p.name && ts.isIdentifier(p.name) && p.name.text === "tables",
        )
      : [];
  const tables = tablesProps.length === 1 ? tablesProps[0] : undefined;
  const value =
    tables && ts.isPropertyAssignment(tables)
      ? tables.initializer
      : tables && ts.isShorthandPropertyAssignment(tables)
        ? tables.name
        : undefined;
  if (value && ts.isObjectLiteralExpression(value)) {
    const names = value.properties.map((p) =>
      p.name && ts.isIdentifier(p.name) ? p.name.text : "",
    );
    if (names.includes(RATE_LIMIT)) return { kind: "has" };
  }
  if (value && tablesFn) {
    // Top-level `const x = authTables(…)`.
    const results = new Set(
      sf.statements.flatMap((s) =>
        ts.isVariableStatement(s) && (s.declarationList.flags & ts.NodeFlags.Const) !== 0
          ? s.declarationList.declarations.flatMap((d) =>
              ts.isIdentifier(d.name) && d.initializer && callsTables(ts, d.initializer, tablesFn)
                ? [d.name.text]
                : [],
            )
          : [],
      ),
    );
    const isResult = (node: TS.Expression) => {
      const inner = unwrap(ts, node);
      return (
        callsTables(ts, inner, tablesFn) || (ts.isIdentifier(inner) && results.has(inner.text))
      );
    };
    const inner = unwrap(ts, value);
    if (
      isResult(inner) ||
      (ts.isObjectLiteralExpression(inner) &&
        inner.properties.some((p) => ts.isSpreadAssignment(p) && isResult(p.expression)))
    ) {
      return { kind: "carries" };
    }
  }

  const imports = sf.statements.filter(
    (s): s is TS.ImportDeclaration =>
      ts.isImportDeclaration(s) &&
      ts.isStringLiteral(s.moduleSpecifier) &&
      s.moduleSpecifier.text === SCHEMA_IMPORT &&
      !!s.importClause?.namedBindings &&
      ts.isNamedImports(s.importClause.namedBindings),
  );
  const schemaImport = imports.length === 1 ? imports[0] : undefined;
  const elements = (schemaImport?.importClause?.namedBindings as TS.NamedImports | undefined)
    ?.elements;
  const importEdit = (): Edit | undefined => {
    if (!elements || elements.length === 0) return undefined;
    // Sorted in, as the app's formatter keeps a named import.
    const after = elements.find((e) => e.name.text.toLowerCase() > RATE_LIMIT.toLowerCase());
    if (after) {
      const start = after.getStart(sf);
      return { start, end: start, text: `${RATE_LIMIT}, ` };
    }
    return appendTo(elements);
  };

  const importLine = () => {
    const edit = importEdit();
    if (!schemaImport || !edit) return `import { ${RATE_LIMIT} } from "${SCHEMA_IMPORT}";`;
    return statementWith(sf, schemaImport, [edit]);
  };
  const tablesLine = () => {
    if (value && ts.isObjectLiteralExpression(value) && value.properties.length > 0 && tables) {
      return `${statementWith(sf, tables, [appendTo(value.properties)])},`;
    }
    return value
      ? `tables: { ...${value.getText(sf)}, ${RATE_LIMIT} },`
      : `tables: { appUser, session, account, verification, ${RATE_LIMIT} },`;
  };
  const lines = [importLine(), tablesLine()];

  const isTemplate =
    value &&
    ts.isObjectLiteralExpression(value) &&
    value.properties.every(
      (p) => ts.isShorthandPropertyAssignment(p) && !p.objectAssignmentInitializer,
    ) &&
    isTemplateNames(value.properties.map((p) => (p.name as TS.Identifier).text)) &&
    !!schemaImport &&
    schemaImport.importClause?.phaseModifier === undefined &&
    TEMPLATE_TABLES.every((name) =>
      elements?.some((e) => !e.propertyName && !e.isTypeOnly && e.name.text === name),
    ) &&
    !topLevel(ts, sf).bound.has(RATE_LIMIT);
  if (!isTemplate || !value || !ts.isObjectLiteralExpression(value)) {
    return { kind: "manual", lines, replace: true };
  }
  const edits = [appendTo(value.properties), importEdit() as Edit];
  return { kind: "edit", text: applyEdits(text, edits), lines };
}

/** An expression without the parentheses, `as`, `satisfies` and `!` around it. */
function unwrap(ts: Ts, node: TS.Expression): TS.Expression {
  let at = node;
  while (
    ts.isParenthesizedExpression(at) ||
    ts.isAsExpression(at) ||
    ts.isSatisfiesExpression(at) ||
    ts.isNonNullExpression(at)
  ) {
    at = at.expression;
  }
  return at;
}

const callsTables = (ts: Ts, node: TS.Expression, tablesFn: string) => {
  const inner = unwrap(ts, node);
  return (
    ts.isCallExpression(inner) &&
    ts.isIdentifier(inner.expression) &&
    inner.expression.text === tablesFn
  );
};
