// The suite move: the app onto the suite's packages. It adds the `@wwchen/stack-*` packages to package.json and to pnpm-workspace.yaml's release-age exemptions, and moves imports of the stack's old paths to them. It changes nothing on an app already moved.
//
// Imports are found with the TypeScript compiler API, never by searching text: a comment or a string that names an old path stays as it is.
import type * as TS from "typescript";
import {
  type Edit,
  type FileChange,
  hasIdentifier,
  splitDeclaration,
  type Todo,
  type Ts,
} from "./syntax.ts";

export const STACK = "@wwchen/stack";
export const AUTH = "@wwchen/stack-auth";
export const NOTIFY = "@wwchen/stack-notify";
/** The packages the suite move adds to the app, at the stack's version. */
export const SUITE = [AUTH, NOTIFY];
const MAIL = "@wwchen/stack/mail";
/** Each old path and the specifier that replaces it. A Map, so no string matches an inherited property name. */
const MOVED = new Map<string, string>([
  ["@wwchen/stack/auth", AUTH],
  ["@wwchen/stack/auth/better-auth", `${AUTH}/better-auth`],
  ["@wwchen/stack/auth/proxy", `${AUTH}/proxy`],
  [MAIL, NOTIFY],
]);
/** Vitest's calls whose first argument is a module specifier: a mock left on an old path stops applying once the code imports the new one. */
export const VI_MODULE_CALLS = new Set([
  "mock",
  "doMock",
  "unmock",
  "doUnmock",
  "importActual",
  "importMock",
]);
/** The one name `@wwchen/stack/mail` exports that lives in auth, not notify. */
const MAGIC = "waitForMagicLink";

export const WORKSPACE = "pnpm-workspace.yaml";
export const RELEASE_AGE_EXCLUDE = "minimumReleaseAgeExclude";
const SECTIONS = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"];

type Pkg = Record<string, unknown>;
const sectionsOf = (pkg: Pkg) =>
  SECTIONS.map((s) => (pkg[s] as Record<string, string> | undefined) ?? {});

/** Whether package.json names `name` in any dependency section. */
export const dependsOn = (pkgText: string, name: string) =>
  sectionsOf(JSON.parse(pkgText) as Pkg).some((section) => Object.hasOwn(section, name));

/**
 * The app's package.json with every package of `names` it lacks, sorted in among `dependencies`; nothing else moves. Each is added at `version`, or at the app's own `workspace:` spec for the stack when it takes the stack from its workspace.
 */
export function addPackages(
  text: string,
  names: string[],
  version: string,
): { text: string; added: string[]; spec: string } {
  const pkg = JSON.parse(text) as Pkg;
  const sections = sectionsOf(pkg);
  const stackSpec = sections.map((section) => section[STACK]).find(Boolean);
  const spec = stackSpec?.startsWith("workspace:") ? stackSpec : version;
  const added = names.filter((name) => !dependsOn(text, name)).sort();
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
export function suitePackages(pkgText: string): string[] {
  const names = sectionsOf(JSON.parse(pkgText) as Pkg)
    .flatMap((section) => Object.keys(section))
    .filter((name) => name === STACK || name.startsWith(`${STACK}-`));
  return [...new Set(names)].sort();
}

export type WorkspaceEdit = { text?: string; added: string[]; manual: string[] };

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
 * pnpm-workspace.yaml with every one of `names` in `minimumReleaseAgeExclude`, so an upgrade installs a release on the day it ships: missing names go in after the list's last `@wwchen/` entry (or its end), quoted and indented as its items are. Where only `minimumReleaseAge` is set, the key is added after it. Nothing where neither key is set (no name is exempt from the hold), the hold is off, or there is no file; the names to add when the key holds something else.
 */
export function releaseAgeEdit(text: string | undefined, names: string[]): WorkspaceEdit {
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

  const keyLine = lines[keyAt] as string;
  const rest = keyLine.slice(RELEASE_AGE_EXCLUDE.length + 1);
  const missingFrom = (entries: Scalar[]) =>
    names.filter((name) => !entries.some((entry) => exempts(entry.value, name)));
  const unreadable: WorkspaceEdit = {
    added: [],
    manual: [
      `${WORKSPACE}'s ${RELEASE_AGE_EXCLUDE} is not a list the upgrade can read; add these to it by hand, or a release of them is held for a day:`,
      ...names.map((name) => `  - ${quoted(name, '"')}`),
    ],
  };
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
  // Each name goes before the first `@wwchen/` entry that sorts after it, so a sorted list stays sorted; else after the last.
  const ours = items.filter((item) => item.scalar.value.startsWith("@wwchen/"));
  const placed = missing.map((name, order) => ({
    name,
    order,
    at: ours.find((item) => item.scalar.value > name)?.at ?? (last?.at ?? keyAt) + 1,
  }));
  // Spliced from the bottom up, so each line number still points where it did.
  for (const { name, at } of placed.sort((a, b) => b.at - a.at || b.order - a.order)) {
    lines.splice(at, 0, `${indent}- ${quoted(name, quote)}`);
  }
  return { text: lines.join("\n"), added: missing, manual: [] };
}

/** Moves every import and export specifier (static, dynamic, `import type`, `import x = require`) off the old paths. Comments and other strings are never changed; a string that is exactly an old path is pointed out. */
export function moveImports(ts: Ts, sf: TS.SourceFile, path: string): FileChange {
  const edits: Edit[] = [];
  const todos: Todo[] = [];
  const specifiers = new Set<TS.Node>();
  let usesMagic: boolean | undefined;
  const mentionsMagic = () => {
    usesMagic ??= hasIdentifier(ts, sf, new Set([MAGIC]));
    return usesMagic;
  };
  const replace = (literal: TS.StringLiteralLike, to: string) =>
    edits.push({ start: literal.getStart(sf) + 1, end: literal.end - 1, text: to });
  /** A specifier that brings in the module whole (namespace, dynamic, `require`, type query). */
  const whole = (literal: TS.StringLiteralLike) => {
    const to = MOVED.get(literal.text);
    if (!to) return;
    if (literal.text === MAIL && mentionsMagic()) {
      todos.push({
        pos: literal.getStart(sf),
        say: (line) =>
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
        const split = splitDeclaration(ts, sf, node, new Set([MAGIC]), AUTH, NOTIFY);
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
      todos.push({
        pos: node.getStart(sf),
        say: (line) =>
          `${path}:${line}: a string names "${name}" outside an import; if it names the module, change it to "${MOVED.get(name)}"`,
      });
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return { edits, todos };
}
