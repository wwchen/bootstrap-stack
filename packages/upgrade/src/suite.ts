// The suite move: the app onto the suite's packages. It adds the `@wwchen/stack-*` packages the app's imports of 0.9's paths need to package.json, moves those imports to them, and exempts the suite from pnpm's release-age hold in pnpm-workspace.yaml by pattern. It changes nothing on an app already moved.
//
// Imports are found with the TypeScript compiler API, never by searching text: a comment or a string that names an old path stays as it is.
import type * as TS from "typescript";
import { AUTH, NOTIFY, STACK } from "./modules.ts";
import { WORKSPACE } from "./paths.ts";
import {
  type Edit,
  type FileChange,
  hasIdentifier,
  moduleReferences,
  parse,
  splitDeclaration,
  type Todo,
  type Ts,
} from "./syntax.ts";

const MAIL = `${STACK}/mail`;
/** Each old path and the specifier that replaces it. A Map, so no string matches an inherited property name. */
const MOVED = new Map<string, string>([
  [`${STACK}/auth`, AUTH],
  [`${STACK}/auth/better-auth`, `${AUTH}/better-auth`],
  [`${STACK}/auth/proxy`, `${AUTH}/proxy`],
  [MAIL, NOTIFY],
]);
/** The one name `@wwchen/stack/mail` exports that lives in auth, not notify. */
const MAGIC = "waitForMagicLink";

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

/** The suite's packages an app needs for its imports of 0.9's paths: auth for sign-in's (and mail's `waitForMagicLink`), notify for mail's and for auth, which needs it. Only a file that names an old path is parsed. */
export function suiteNeeds(ts: Ts, sources: ReadonlyMap<string, string>): string[] {
  const needs = new Set<string>();
  for (const [path, text] of sources) {
    if (!text.includes(`${STACK}/auth`) && !text.includes(MAIL)) continue;
    const sf = parse(ts, path, text);
    for (const { literal } of moduleReferences(ts, sf)) {
      const to = MOVED.get(literal.text);
      if (to === NOTIFY) {
        needs.add(NOTIFY);
        if (hasIdentifier(ts, sf, new Set([MAGIC]))) needs.add(AUTH);
      } else if (to) needs.add(AUTH);
    }
  }
  if (needs.has(AUTH)) needs.add(NOTIFY);
  return [...needs].sort();
}

export type WorkspaceEdit = {
  text?: string;
  /** Whether the pattern went in. */
  added: boolean;
  /** The `@wwchen/` entries the pattern takes the place of. */
  replaced: string[];
  manual: string[];
};

/** The exemption that covers every package of the stack, the upgrade among them, and any the app adds later. */
export const SUITE_PATTERN = "@wwchen/*";
/** The comment 0.10's template wrote above the list, and this release's. */
const COMMENT_0_10 =
  "# The stack's packages and LDS (which the stack pins exactly) are exempt by name from the app's release-age hold, where it sets one (minimumReleaseAge), so the copier-update PR can install a release on the day it ships. The upgrade that `copier update` runs with `pnpm dlx` is listed so the list names the whole suite, for an app that also installs it: a hold set in this file never reaches `pnpm dlx`.";
const COMMENT =
  "# The stack's packages and LDS (which the stack pins exactly) are exempt by pattern from the app's release-age hold, where it sets one (minimumReleaseAge), so the copier-update PR can install a release on the day it ships. The upgrade that `copier update` runs with `pnpm dlx` is among them, for an app that also installs it: a hold set in this file never reaches `pnpm dlx`.";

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

/** A scalar's text with its value replaced, in the quote it is written with. */
const requoted = (raw: string, scalar: Scalar, value: string) =>
  raw.replace(
    `${scalar.quote}${scalar.value}${scalar.quote}`,
    `${scalar.quote}${value}${scalar.quote}`,
  );

/**
 * pnpm-workspace.yaml with `"@wwchen/*"` in `minimumReleaseAgeExclude`, so an upgrade installs a release of any of the stack's packages on the day it ships: it takes the place of the list's first `@wwchen/` entry, keeping its quote and comment, and the other `@wwchen/` entries go; with none, it goes at the end. Where only `minimumReleaseAge` is set, the key is added after it. Nothing where the pattern is there already, neither key is set (nothing is held back), the hold is off, or there is no file; a line to do by hand where the key holds something else. 0.10's template comment above the list takes this release's.
 */
export function releaseAgeEdit(text: string | undefined): WorkspaceEdit {
  const none: WorkspaceEdit = { added: false, replaced: [], manual: [] };
  if (text === undefined) return none;
  const lines = text.split("\n");
  const quoted = (quote: string) => `${quote || '"'}${SUITE_PATTERN}${quote || '"'}`;
  const keyAt = lines.findIndex((line) => line.startsWith(`${RELEASE_AGE_EXCLUDE}:`));
  const done = (replaced: string[]): WorkspaceEdit => {
    const at = lines.indexOf(COMMENT_0_10);
    if (at !== -1 && lines.indexOf(COMMENT_0_10, at + 1) === -1) lines[at] = COMMENT;
    return { text: lines.join("\n"), added: true, replaced, manual: [] };
  };

  if (keyAt === -1) {
    const ageAt = lines.findIndex((line) => /^minimumReleaseAge\s*:/.test(line));
    const age = ageAt === -1 ? undefined : (lines[ageAt] as string).replace(/^[^:]*:|#.*$/g, "");
    if (age === undefined || /^\s*0*\s*$/.test(age)) return none;
    lines.splice(ageAt + 1, 0, `${RELEASE_AGE_EXCLUDE}:`, `  - ${quoted('"')}`);
    return done([]);
  }

  const keyLine = lines[keyAt] as string;
  const rest = keyLine.slice(RELEASE_AGE_EXCLUDE.length + 1);
  const unreadable: WorkspaceEdit = {
    added: false,
    replaced: [],
    manual: [
      `${WORKSPACE}'s ${RELEASE_AGE_EXCLUDE} is not a list the upgrade can read; add this to it by hand, or the app's release-age hold, where it sets one, holds back a release of the stack's packages:`,
      `  - ${quoted('"')}`,
    ],
  };
  const ours = (scalar: Scalar) => scalar.value.startsWith("@wwchen/");

  // A flow list on the key's line: `[a, "b"]`.
  const flow = /^(\s*\[)(.*)\](\s*(?:#.*)?)$/.exec(rest);
  if (flow) {
    const inner = flow[2] as string;
    const pieces = inner.trim() === "" ? [] : inner.split(",");
    const entries = pieces.map(readScalar);
    if (entries.some((entry) => entry === undefined)) return unreadable;
    const read = entries as Scalar[];
    if (read.some((entry) => entry.value === SUITE_PATTERN)) return none;
    const first = read.findIndex(ours);
    let rewritten: string;
    if (first === -1) {
      const pattern = quoted(read.at(-1)?.quote ?? '"');
      rewritten =
        pieces.length === 0
          ? pattern
          : `${inner.trimEnd()}, ${pattern}${inner.slice(inner.trimEnd().length)}`;
    } else {
      rewritten = pieces
        .flatMap((piece, i) => {
          const entry = read[i] as Scalar;
          if (i === first) return [requoted(piece, entry, SUITE_PATTERN)];
          return ours(entry) ? [] : [piece];
        })
        .join(",");
    }
    lines[keyAt] = `${RELEASE_AGE_EXCLUDE}:${flow[1]}${rewritten}]${flow[3]}`;
    return done(read.filter(ours).map((entry) => entry.value));
  }
  if (!/^\s*(#.*)?$/.test(rest)) return unreadable;

  // A block list under the key: `- item` lines, with blank and comment lines among them.
  const items: { at: number; indent: string; raw: string; scalar: Scalar }[] = [];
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
    items.push({ at, indent: item[1] as string, raw: line, scalar });
  }
  if (items.some((item) => item.scalar.value === SUITE_PATTERN)) return none;
  const mine = items.filter((item) => ours(item.scalar));
  const [first] = mine;
  if (!first) {
    const last = items.at(-1);
    const item = `${last?.indent ?? "  "}- ${quoted(last?.scalar.quote ?? '"')}`;
    lines.splice((last?.at ?? keyAt) + 1, 0, item);
    return done([]);
  }
  // Spliced from the bottom up, so each line number still points where it did.
  for (const item of mine.slice(1).reverse()) lines.splice(item.at, 1);
  lines[first.at] = requoted(first.raw, first.scalar, SUITE_PATTERN);
  return done(mine.map((item) => item.scalar.value));
}

/** Moves every import and export specifier (static, dynamic, `import type`, `import x = require`, `vi.mock`) off the old paths. Comments and other strings are never changed; a string that is exactly an old path is pointed out on every run while it is there. */
export function moveImports(ts: Ts, sf: TS.SourceFile, path: string): FileChange {
  const edits: Edit[] = [];
  const todos: Todo[] = [];
  let usesMagic: boolean | undefined;
  const mentionsMagic = () => {
    usesMagic ??= hasIdentifier(ts, sf, new Set([MAGIC]));
    return usesMagic;
  };
  const replace = (literal: TS.StringLiteralLike, to: string) =>
    edits.push({ start: literal.getStart(sf) + 1, end: literal.end - 1, text: to });
  /** A specifier that brings in the module whole (namespace, dynamic, `require`, type query, mock). */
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

  const references = moduleReferences(ts, sf);
  for (const { literal, declaration } of references) {
    if (!declaration) whole(literal);
    else if (literal.text !== MAIL) {
      const to = MOVED.get(literal.text);
      if (to) replace(literal, to);
    } else {
      const split = splitDeclaration(ts, sf, declaration, new Set([MAGIC]), AUTH, NOTIFY);
      if (split === "whole") whole(literal);
      else edits.push(split);
    }
  }

  // A string that is exactly an old path may name the module (a path built for `import()`, a mock's name). No old path resolves in this release, so such a string is broken wherever it is used as one: it is pointed out on every run, whatever else changes.
  const specifiers = new Set<TS.Node>(references.map((r) => r.literal));
  const visit = (node: TS.Node): void => {
    if (ts.isStringLiteralLike(node) && !specifiers.has(node) && MOVED.has(node.text)) {
      const { text: name } = node;
      todos.push({
        pos: node.getStart(sf),
        say: (line) =>
          `${path}:${line}: a string names "${name}" outside an import, a path ${STACK} does not export; if it names the module, change it to "${MOVED.get(name)}"`,
      });
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return { edits, todos };
}
