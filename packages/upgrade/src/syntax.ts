// The syntax-tree helpers every edit shares. A change is a text splice at a node's position; the upgrade then formats each file it wrote with the app's Biome, when the app has one.
import { posix } from "node:path";
import type * as TS from "typescript";
import { STACK } from "./modules.ts";

export type Ts = typeof TS;

/** Text `[start, end)` becomes `text`. */
export type Edit = { start: number; end: number; text: string };

/**
 * Something to do by hand, found at `pos` in a file's text: `say` words it once the line is known, counted in the file as the upgrade leaves it. A `whileChanging` one is said only on a run that changes the app, in any file: it marks something an app already moved may keep on purpose, so a settled app hears nothing.
 */
export type Todo = { pos: number; say(line: number): string; whileChanging?: boolean };

/** What one edit makes of a file: the splices, and what it leaves to do by hand. */
export type FileChange = { edits: Edit[]; todos: Todo[] };

export const NO_CHANGE: FileChange = { edits: [], todos: [] };

export function parse(ts: Ts, path: string, text: string): TS.SourceFile {
  const kind = path.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  return ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, kind);
}

/** The first syntax error in a parsed file, worded; undefined when it parses. The parser keeps them on the source file. */
export function syntaxError(
  ts: Ts,
  sf: TS.SourceFile,
): { pos: number; message: string } | undefined {
  const [first] = (sf as { parseDiagnostics?: TS.DiagnosticWithLocation[] }).parseDiagnostics ?? [];
  return (
    first && { pos: first.start, message: ts.flattenDiagnosticMessageText(first.messageText, " ") }
  );
}

/** Whether a file holds a merge conflict's `<<<<<<<` marker, which no edit parses past. */
export const hasConflictMarkers = (text: string) => /^<{7}(?: |$)/m.test(text);

/** Applies every edit, last first. Of two edits at one position, the wider goes first, so a text inserted where another is removed survives. */
export function applyEdits(text: string, edits: Edit[]): string {
  let out = text;
  for (const edit of [...edits].sort((a, b) => b.start - a.start || b.end - a.end)) {
    out = out.slice(0, edit.start) + edit.text + out.slice(edit.end);
  }
  return out;
}

/** Where a position of the text lands once `edits` are applied; a position inside a replaced range lands at its start. */
export function mapPos(edits: Edit[], pos: number): number {
  let shift = 0;
  for (const edit of edits) {
    if (edit.end <= pos) shift += edit.text.length - (edit.end - edit.start);
    else if (edit.start < pos) shift += edit.start - pos;
  }
  return pos + shift;
}

/** The 1-based line of a position. */
export const lineOf = (text: string, pos: number) => text.slice(0, pos).split("\n").length;

export function hasIdentifier(ts: Ts, sf: TS.SourceFile, names: ReadonlySet<string>): boolean {
  const visit = (node: TS.Node): boolean =>
    (ts.isIdentifier(node) && names.has(node.text)) || (ts.forEachChild(node, visit) ?? false);
  return visit(sf);
}

/** Whether an identifier reads what its name is bound to. A member's name (a property read, a key, a member of a class or a type, the property a pattern takes) and a parameter's own name read nothing; a shorthand property does. */
export function readsBinding(ts: Ts, id: TS.Identifier): boolean {
  const { parent } = id;
  if (ts.isQualifiedName(parent)) return parent.left === id;
  if (ts.isBindingElement(parent)) return parent.propertyName !== id;
  if (
    ts.isPropertyAccessExpression(parent) ||
    ts.isPropertyAssignment(parent) ||
    ts.isClassElement(parent) ||
    ts.isTypeElement(parent) ||
    ts.isParameter(parent)
  ) {
    return parent.name !== id;
  }
  return true;
}

/** Whether the file declares `name` as a value besides importing it: a parameter, a variable, a function or a class of that name hides the import wherever it is in scope. A name inside a type hides nothing. */
export function declaresValue(ts: Ts, sf: TS.SourceFile, name: string): boolean {
  // TypeScript counts what a class extends as a type, though it is a value, which may hold a function of its own.
  const isType = (node: TS.Node) => ts.isTypeNode(node) && !ts.isExpressionWithTypeArguments(node);
  const visit = (node: TS.Node): boolean => {
    if (ts.isImportDeclaration(node) || isType(node) || ts.isInterfaceDeclaration(node)) {
      return false;
    }
    const declares =
      (ts.isVariableDeclaration(node) ||
        ts.isParameter(node) ||
        ts.isBindingElement(node) ||
        ts.isFunctionDeclaration(node) ||
        ts.isFunctionExpression(node) ||
        ts.isClassLike(node) ||
        ts.isEnumDeclaration(node) ||
        ts.isModuleDeclaration(node)) &&
      node.name !== undefined &&
      ts.isIdentifier(node.name) &&
      node.name.text === name;
    return declares || (ts.forEachChild(node, visit) ?? false);
  };
  return visit(sf);
}

/** Vitest's calls whose first argument is a module specifier: a mock left on an old path stops applying once the code imports the new one. */
export const VI_MODULE_CALLS = new Set([
  "mock",
  "doMock",
  "unmock",
  "doUnmock",
  "importActual",
  "importMock",
]);

/** A string in a file that names a module. `declaration` is the import or export declaration it is the specifier of; any other reference (`import x = require`, `import()`, `import("m").T`, `vi.mock`) brings the module in whole. */
export type ModuleReference = {
  literal: TS.StringLiteralLike;
  declaration?: TS.ImportDeclaration | TS.ExportDeclaration;
};

/** Every reference to a module in a file, in the order they are written. */
export function moduleReferences(ts: Ts, sf: TS.SourceFile): ModuleReference[] {
  const found: ModuleReference[] = [];
  const visit = (node: TS.Node): void => {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      found.push({ literal: node.moduleSpecifier, declaration: node });
    } else if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference) &&
      ts.isStringLiteralLike(node.moduleReference.expression)
    ) {
      found.push({ literal: node.moduleReference.expression });
    } else if (
      ts.isImportTypeNode(node) &&
      ts.isLiteralTypeNode(node.argument) &&
      ts.isStringLiteral(node.argument.literal)
    ) {
      found.push({ literal: node.argument.literal });
    } else if (
      ts.isCallExpression(node) &&
      node.arguments[0] &&
      ts.isStringLiteralLike(node.arguments[0])
    ) {
      const callee = node.expression;
      const dynamic = callee.kind === ts.SyntaxKind.ImportKeyword;
      const mock =
        ts.isPropertyAccessExpression(callee) &&
        ts.isIdentifier(callee.expression) &&
        callee.expression.text === "vi" &&
        VI_MODULE_CALLS.has(callee.name.text);
      if (dynamic || mock) found.push({ literal: node.arguments[0] });
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

/** How a release's step moves a set of the stack's paths: each old path with the specifier that replaces it, which specifiers are old paths, and the line to do by hand for an old path `moved` does not hold, worded after `<file>:<line>: `. */
export type PathMove = {
  moved: ReadonlyMap<string, string>;
  isOld(specifier: string): boolean;
  unknown(specifier: string): string;
};

/**
 * Moves every module reference (static, dynamic, side-effect, `import type`, `import x = require`, `vi.mock`) on one of `move.moved`'s paths to its new specifier, splicing the literal's text so its quote stays. Any other path `move.isOld` accepts is a line to do by hand, worded by `move.unknown`. A comment is never changed. A string outside an import that is exactly one of `move.moved`'s paths may name the module (a path built for `import()`, a mock's name), and no old path resolves once the step has run, so it is pointed out on every run while it is there.
 */
export function movePaths(ts: Ts, sf: TS.SourceFile, path: string, move: PathMove): FileChange {
  const edits: Edit[] = [];
  const todos: Todo[] = [];
  const references = moduleReferences(ts, sf);
  for (const { literal } of references) {
    if (!move.isOld(literal.text)) continue;
    const to = move.moved.get(literal.text);
    if (to) {
      edits.push({ start: literal.getStart(sf) + 1, end: literal.end - 1, text: to });
      continue;
    }
    const said = move.unknown(literal.text);
    todos.push({ pos: literal.getStart(sf), say: (line) => `${path}:${line}: ${said}` });
  }

  const specifiers = new Set<TS.Node>(references.map((r) => r.literal));
  const visit = (node: TS.Node): void => {
    if (ts.isStringLiteralLike(node) && !specifiers.has(node)) {
      const { text: name } = node;
      const to = move.moved.get(name);
      if (to) {
        todos.push({
          pos: node.getStart(sf),
          say: (line) =>
            `${path}:${line}: a string names "${name}" outside an import, a path ${STACK} does not export; if it names the module, change it to "${to}"`,
        });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return { edits, todos };
}

/** The app's file `target` as a relative import from a file at `path`, with its `.ts` extension: the CLI loads the app's modules with Node's type stripping. */
export function relativeImport(path: string, target: string): string {
  const to = posix.relative(posix.dirname(path), target);
  return to.startsWith("../") ? to : `./${to}`;
}

/** Whether a specifier in a file at `path` names the app's file `target`: relative, or through the `@/` alias, with its extension or without. */
export function namesModule(path: string, specifier: string, target: string): boolean {
  const module = target.replace(/\.ts$/, "");
  const bare = specifier.replace(/\.[jt]s$/, "");
  if (bare.startsWith("@/")) return `src/${bare.slice(2)}` === module;
  return bare.startsWith(".") && posix.join(posix.dirname(path), bare) === module;
}

/** The static import declarations of `module`. */
export const importsOf = (ts: Ts, sf: TS.SourceFile, module: string): TS.ImportDeclaration[] =>
  sf.statements.filter(
    (s): s is TS.ImportDeclaration =>
      ts.isImportDeclaration(s) &&
      ts.isStringLiteral(s.moduleSpecifier) &&
      s.moduleSpecifier.text === module,
  );

/** The names a file binds `module`'s export `name` to (`import { name as local }`), and its namespace imports of `module` (`import * as ns`). */
export function bindingsOf(
  ts: Ts,
  sf: TS.SourceFile,
  module: string,
  name: string,
): { locals: Set<string>; namespaces: Set<string> } {
  const locals = new Set<string>();
  const namespaces = new Set<string>();
  for (const decl of importsOf(ts, sf, module)) {
    const bindings = decl.importClause?.namedBindings;
    if (!bindings) continue;
    if (ts.isNamespaceImport(bindings)) namespaces.add(bindings.name.text);
    else {
      for (const el of bindings.elements) {
        if ((el.propertyName ?? el.name).text === name) locals.add(el.name.text);
      }
    }
  }
  return { locals, namespaces };
}

/** Whether a call's callee is one of the bindings: `name(…)` or `ns.name(…)`. */
export function calls(
  ts: Ts,
  call: TS.CallExpression,
  name: string,
  bindings: { locals: Set<string>; namespaces: Set<string> },
): boolean {
  const callee = call.expression;
  if (ts.isIdentifier(callee)) return bindings.locals.has(callee.text);
  return (
    ts.isPropertyAccessExpression(callee) &&
    ts.isIdentifier(callee.expression) &&
    bindings.namespaces.has(callee.expression.text) &&
    callee.name.text === name
  );
}

/** Every call in the file of one of `name`'s bindings. */
export function callsOf(
  ts: Ts,
  sf: TS.SourceFile,
  name: string,
  bindings: { locals: Set<string>; namespaces: Set<string> },
): TS.CallExpression[] {
  const found: TS.CallExpression[] = [];
  const visit = (node: TS.Node): void => {
    if (ts.isCallExpression(node) && calls(ts, node, name, bindings)) found.push(node);
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

/** A property's name, when it is an identifier or a string. */
export function propertyName(ts: Ts, prop: TS.ObjectLiteralElementLike): string | undefined {
  if (!ts.isPropertyAssignment(prop) && !ts.isShorthandPropertyAssignment(prop)) return undefined;
  return ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name) ? prop.name.text : undefined;
}

/** An object literal's property by name. */
export const findProperty = (ts: Ts, obj: TS.ObjectLiteralExpression, name: string) =>
  obj.properties.find((p) => propertyName(ts, p) === name);

/** A property's value as written: its initializer, or the name of a shorthand property. */
export function valueText(ts: Ts, sf: TS.SourceFile, prop: TS.ObjectLiteralElementLike): string {
  if (ts.isShorthandPropertyAssignment(prop)) return prop.name.getText(sf);
  return ts.isPropertyAssignment(prop) ? prop.initializer.getText(sf) : prop.getText(sf);
}

/** A property's value, unwrapped from `as` and `satisfies`. */
export function propertyValue(
  ts: Ts,
  prop: TS.ObjectLiteralElementLike,
): TS.Expression | undefined {
  if (!ts.isPropertyAssignment(prop)) return undefined;
  let value = prop.initializer;
  while (ts.isAsExpression(value) || ts.isSatisfiesExpression(value)) value = value.expression;
  return value;
}

/** An expression without the `as`, `satisfies` and parentheses around it. */
export function unwrap(ts: Ts, expr: TS.Expression): TS.Expression {
  let at = expr;
  while (
    ts.isAsExpression(at) ||
    ts.isSatisfiesExpression(at) ||
    ts.isParenthesizedExpression(at)
  ) {
    at = at.expression;
  }
  return at;
}

/** A call's options as an object literal: written in place, or a name the file binds once, with `const`, to one. Undefined for anything else (an import, a call, a `let`). */
export function objectArgument(
  ts: Ts,
  sf: TS.SourceFile,
  arg: TS.Expression | undefined,
): TS.ObjectLiteralExpression | undefined {
  if (!arg) return undefined;
  const value = unwrap(ts, arg);
  if (ts.isObjectLiteralExpression(value)) return value;
  if (!ts.isIdentifier(value)) return undefined;
  const declarations: TS.VariableDeclaration[] = [];
  const visit = (node: TS.Node): void => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === value.text
    ) {
      declarations.push(node);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  const [only] = declarations;
  if (declarations.length !== 1 || !only?.initializer) return undefined;
  if (!(only.parent.flags & ts.NodeFlags.Const)) return undefined;
  const init = unwrap(ts, only.initializer);
  return ts.isObjectLiteralExpression(init) ? init : undefined;
}

/** The expression's text, parenthesized when a member access on it would bind wrong (`a ?? b` becomes `(a ?? b)`). */
export function memberBase(ts: Ts, sf: TS.SourceFile, expr: TS.Expression): string {
  const text = expr.getText(sf);
  const plain =
    ts.isIdentifier(expr) ||
    ts.isPropertyAccessExpression(expr) ||
    ts.isElementAccessExpression(expr) ||
    ts.isCallExpression(expr) ||
    ts.isParenthesizedExpression(expr) ||
    expr.kind === ts.SyntaxKind.ThisKeyword;
  return plain ? text : `(${text})`;
}

/** How a file's lines end: `\r\n` where its first one does. */
export const lineEnd = (text: string) => /\r?\n/.exec(text)?.[0] ?? "\n";

const lineStart = (text: string, pos: number) => text.lastIndexOf("\n", pos - 1) + 1;

/** The position just past the end of `pos`'s line, its newline included. */
function nextLine(text: string, pos: number): number {
  const at = text.indexOf("\n", pos);
  return at === -1 ? text.length : at + 1;
}

/** The position just past a comma that follows `pos` (whitespace between), or undefined. */
function commaAfter(text: string, pos: number): number | undefined {
  const at = pos + (/^\s*/.exec(text.slice(pos))?.[0].length ?? 0);
  return text[at] === "," ? at + 1 : undefined;
}

type Container = TS.ObjectLiteralExpression | TS.ArrayLiteralExpression;
const elementsOf = (ts: Ts, c: Container): readonly TS.Node[] =>
  ts.isObjectLiteralExpression(c) ? c.properties : c.elements;

/**
 * Rewrites an object or array literal's elements as splices: `map` gives each element's new text (null removes it; its own text keeps it), `prepend` and `append` add elements at either end. A literal on one line is rewritten as one line; one with each element and the closing bracket starting a line of its own keeps that layout, new elements taking the first element's indent. Undefined for any other layout, which the caller leaves for a person.
 */
export function rewriteElements(
  ts: Ts,
  sf: TS.SourceFile,
  container: Container,
  opts: { map?: (el: TS.Node) => string | null; prepend?: string[]; append?: string[] },
): Edit[] | undefined {
  const text = sf.text;
  const elements = elementsOf(ts, container);
  const own = (el: TS.Node) => el.getText(sf);
  const mapped = elements.map((el) => (opts.map ? opts.map(el) : own(el)));
  const prepend = opts.prepend ?? [];
  const append = opts.append ?? [];
  const open = container.getStart(sf);
  const close = container.end - 1;
  const [open_, close_] = ts.isObjectLiteralExpression(container) ? ["{", "}"] : ["[", "]"];
  const items = [...prepend, ...mapped.filter((t): t is string => t !== null), ...append];
  const unchanged =
    prepend.length + append.length === 0 &&
    mapped.every((t, i) => t === own(elements[i] as TS.Node));
  if (unchanged) return [];

  const first = elements[0];
  const last = elements.at(-1);
  if (!first || !last) {
    const inner = items.join(", ");
    const body = ts.isObjectLiteralExpression(container) ? ` ${inner} ` : inner;
    return [{ start: open, end: container.end, text: `${open_}${body}${close_}` }];
  }
  if (!text.slice(open, container.end).includes("\n")) {
    if (items.length === 0) return [{ start: open, end: container.end, text: `${open_}${close_}` }];
    return [{ start: first.getStart(sf), end: last.end, text: items.join(", ") }];
  }

  const startsLine = (pos: number) => text.slice(lineStart(text, pos), pos).trim() === "";
  if (!elements.every((el) => startsLine(el.getStart(sf))) || !startsLine(close)) return undefined;
  const firstStart = first.getStart(sf);
  const indent = text.slice(lineStart(text, firstStart), firstStart);
  const trailing = commaAfter(text, last.end) !== undefined;
  const eol = lineEnd(text);
  const edits: Edit[] = [];
  elements.forEach((el, i) => {
    const to = mapped[i];
    if (to === null) {
      const start = el.getStart(sf);
      edits.push({
        start: lineStart(text, start),
        end: nextLine(text, commaAfter(text, el.end) ?? el.end),
        text: "",
      });
    } else if (to !== own(el)) {
      edits.push({ start: el.getStart(sf), end: el.end, text: to });
    }
  });
  if (prepend.length > 0) {
    const at = nextLine(text, open);
    edits.push({ start: at, end: at, text: prepend.map((t) => `${indent}${t},${eol}`).join("") });
  }
  if (append.length > 0) {
    if (!trailing && mapped.at(-1) !== null)
      edits.push({ start: last.end, end: last.end, text: "," });
    const at = lineStart(text, close);
    const lines = append.map(
      (t, i) => `${indent}${t}${trailing || i < append.length - 1 ? "," : ""}${eol}`,
    );
    edits.push({ start: at, end: at, text: lines.join("") });
  }
  return edits;
}

/**
 * An import or export declaration of one module as one edit: the `picked` names go to `pickedTo` and the rest to `restTo`, in two declarations when it names both. A side-effect import goes to `restTo`; `export *` re-exports the picked names by name from `pickedTo` and the rest from `restTo`. `"whole"` for a namespace import or export, which names nothing.
 */
export function splitDeclaration(
  ts: Ts,
  sf: TS.SourceFile,
  decl: TS.ImportDeclaration | TS.ExportDeclaration,
  picked: ReadonlySet<string>,
  pickedTo: string,
  restTo: string,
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
    if (!clause) return whole(restTo);
    if (clause.namedBindings && ts.isNamespaceImport(clause.namedBindings)) return "whole";
    named = clause.namedBindings;
    defaultName = clause.name;
  } else if (!decl.exportClause) {
    // `export *` re-exports every name the module did: the picked ones from their new home, the rest from the other.
    const names = [...picked].sort().join(", ");
    const byName = applyEdits(original, [
      {
        start: 0,
        end: at(literal),
        text: `export ${decl.isTypeOnly ? "type " : ""}{ ${names} } from `,
      },
      specifier(pickedTo),
    ]);
    return {
      start,
      end: decl.end,
      text: `${byName}\n${indent}${applyEdits(original, [specifier(restTo)])}`,
    };
  } else if (ts.isNamespaceExport(decl.exportClause)) {
    return "whole";
  } else {
    named = decl.exportClause;
  }

  const elements: (TS.ImportSpecifier | TS.ExportSpecifier)[] = [...(named?.elements ?? [])];
  const moving = elements.filter((e) => picked.has((e.propertyName ?? e.name).text));
  const rest = elements.filter((e) => !moving.includes(e));
  if (moving.length === 0) return whole(restTo);
  if (!named || (rest.length === 0 && !defaultName)) return whole(pickedTo);
  // The names between the braces, first to last.
  const names = {
    start: at(elements[0] as TS.Node),
    end: (elements.at(-1) as TS.Node).end - start,
  };
  const list = (nodes: TS.Node[]) => nodes.map((e) => e.getText(sf)).join(", ");
  const pickedPart = applyEdits(original, [
    // `import x, { picked }` keeps the default import with the rest.
    ...(defaultName ? [{ start: at(defaultName), end: at(named), text: "" }] : []),
    { ...names, text: list(moving) },
    specifier(pickedTo),
  ]);
  const restPart = applyEdits(original, [{ ...names, text: list(rest) }, specifier(restTo)]);
  return { start, end: decl.end, text: `${pickedPart}\n${indent}${restPart}` };
}
