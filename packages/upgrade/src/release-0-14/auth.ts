// The app's auth object takes the assume settings and the table that records acting: `createAuth({ provider })` gains `assume`, imported from the file `stack sync` writes from `stack.config.ts`'s settings, and `betterAuthProvider`'s `tables` gains `assumeEvent` beside the four it lists. Both are required, so an app without them fails typecheck.
import { posix } from "node:path";
import type * as TS from "typescript";
import { AUTH } from "../modules.ts";
import {
  bindingsOf,
  calls,
  type Edit,
  type FileChange,
  findProperty,
  hasIdentifier,
  NO_CHANGE,
  objectArgument,
  propertyName,
  rewriteElements,
  type Todo,
  type Ts,
  unwrap,
} from "../syntax.ts";
import { ASSUME_EVENT, BETTER_AUTH } from "./schema.ts";

/** The settings file `stack sync` writes in an app with sign-in. */
export const ASSUME_FILE = "src/lib/assume.ts";
const ASSUME = "assume";
/** The tables `betterAuthProvider` took before this release, by the names it takes them under. */
const TABLES = ["appUser", "session", "account", "verification"];

/** `src/lib/assume.ts` as a relative import from `path`, with its `.ts` extension: the CLI loads the auth object with Node's type stripping. */
export function assumeFrom(path: string): string {
  const relative = posix.relative(posix.dirname(path), ASSUME_FILE);
  return relative.startsWith(".") ? relative : `./${relative}`;
}

/** The rewrite of each `createAuth` call from `@wwchen/stack-auth` without `assume`, and of each `betterAuthProvider` call whose `tables` lists the four tables by name without `assumeEvent`. */
export function authAssumeEdit(ts: Ts, sf: TS.SourceFile, path: string): FileChange {
  if (!sf.text.includes("createAuth") && !sf.text.includes("betterAuthProvider")) return NO_CHANGE;
  const edits: Edit[] = [];
  const todos: Todo[] = [];
  const tables = tablesEdit(ts, sf, path);
  edits.push(...tables.edits);
  todos.push(...tables.todos);

  const createAuth = bindingsOf(ts, sf, AUTH, "createAuth");
  if (createAuth.locals.size + createAuth.namespaces.size === 0) return { edits, todos };
  const from = assumeFrom(path);
  const missing: TS.ObjectLiteralExpression[] = [];
  for (const call of callsOf(ts, sf, "createAuth", createAuth)) {
    const options = objectArgument(ts, sf, call.arguments[0]);
    if (options && findProperty(ts, options, ASSUME)) continue;
    if (!options || options.properties.some((p) => propertyName(ts, p) === undefined)) {
      todos.push({
        pos: call.getStart(sf),
        say: (line) =>
          `${path}:${line}: createAuth's options are not an object the upgrade can read; pass it \`${ASSUME}\`, imported from "${from}", which \`stack sync\` writes from stack.config.ts's settings`,
      });
      continue;
    }
    missing.push(options);
  }
  if (missing.length === 0) return { edits, todos };
  // A name the file already binds `assume` to, or a new import of it, which needs the name free.
  const bound = importedFrom(ts, sf, from, ASSUME);
  if (bound === undefined && hasIdentifier(ts, sf, new Set([ASSUME]))) {
    for (const options of missing) {
      todos.push({
        pos: options.getStart(sf),
        say: (line) =>
          `${path}:${line}: the file already names something \`${ASSUME}\`; pass createAuth the settings \`stack sync\` writes from stack.config.ts, \`${ASSUME}\` from "${from}", under another name`,
      });
    }
    return { edits, todos };
  }
  const local = bound ?? ASSUME;
  const added: Edit[] = [];
  for (const options of missing) {
    const property = local === ASSUME ? ASSUME : `${ASSUME}: ${local}`;
    const multiline = sf.text.slice(options.getStart(sf), options.end).includes("\n");
    const first = options.properties[0];
    const indent = first ? indentOf(sf, first.getStart(sf)) : "";
    const comment = `// Who may view the app as a user, impersonate someone and sign in without mail: \`stack.config.ts\`'s settings, which \`stack sync\` writes to \`${from}\`.`;
    const append = multiline && first ? `${comment}\n${indent}${property}` : property;
    const rewrite = rewriteElements(ts, sf, options, { append: [append] });
    if (rewrite === undefined) {
      todos.push({
        pos: options.getStart(sf),
        say: (line) =>
          `${path}:${line}: pass createAuth \`${ASSUME}\`, imported from "${from}", which \`stack sync\` writes from stack.config.ts's settings`,
      });
      continue;
    }
    added.push(...rewrite);
  }
  if (added.length > 0 && bound === undefined) added.push(importEdit(ts, sf, ASSUME, from));
  return { edits: [...edits, ...added], todos };
}

/** `assumeEvent` added to each `betterAuthProvider` call's `tables` that lists the four tables by name, and to the import that brings them; whatever it cannot read is said. */
function tablesEdit(ts: Ts, sf: TS.SourceFile, path: string): FileChange {
  const provider = bindingsOf(ts, sf, BETTER_AUTH, "betterAuthProvider");
  if (provider.locals.size + provider.namespaces.size === 0) return NO_CHANGE;
  const edits: Edit[] = [];
  const todos: Todo[] = [];
  const cannot = (node: TS.Node) =>
    todos.push({
      pos: node.getStart(sf),
      say: (line) =>
        `${path}:${line}: betterAuthProvider's tables is not an object the upgrade can read; add sign-in's ${ASSUME_EVENT} table to it, which the app's schema exports with the others from authTables()`,
    });
  for (const call of callsOf(ts, sf, "betterAuthProvider", provider)) {
    const options = objectArgument(ts, sf, call.arguments[0]);
    if (!options) {
      cannot(call);
      continue;
    }
    const prop = findProperty(ts, options, "tables");
    if (!prop) {
      // A spread may hold the tables; with none, the call has no tables to add to.
      if (options.properties.some((p) => propertyName(ts, p) === undefined)) cannot(call);
      continue;
    }
    const value = ts.isPropertyAssignment(prop) ? unwrap(ts, prop.initializer) : undefined;
    if (!value || !ts.isObjectLiteralExpression(value)) {
      cannot(prop);
      continue;
    }
    const members = value.properties;
    if (members.some((p) => propertyName(ts, p) === undefined)) {
      cannot(prop);
      continue;
    }
    const names = members.map((p) => propertyName(ts, p) as string);
    if (names.includes(ASSUME_EVENT)) continue;
    if (names.length !== TABLES.length || !TABLES.every((name) => names.includes(name))) continue;
    const locals = members.map((p) =>
      ts.isShorthandPropertyAssignment(p)
        ? p.name
        : unwrap(ts, (p as TS.PropertyAssignment).initializer),
    );
    if (!locals.every(ts.isIdentifier)) {
      cannot(prop);
      continue;
    }
    const source = tableSource(
      ts,
      sf,
      locals.map((id) => (id as TS.Identifier).text),
    );
    const rewrite =
      source &&
      rewriteElements(ts, sf, value, {
        append: [source.local === ASSUME_EVENT ? ASSUME_EVENT : `${ASSUME_EVENT}: ${source.local}`],
      });
    if (!source || !rewrite) {
      cannot(prop);
      continue;
    }
    edits.push(...rewrite, ...(source.edit ? [source.edit] : []));
  }
  return { edits, todos };
}

/** Where the four tables' names come from: one named import, which `assumeEvent` is added to (or already names it), or one `const { … } = authTables()` in the file, which the schema's edit has given `assumeEvent`. */
function tableSource(
  ts: Ts,
  sf: TS.SourceFile,
  locals: string[],
): { local: string; edit?: Edit } | undefined {
  for (const decl of sf.statements.filter(ts.isImportDeclaration)) {
    const named = decl.importClause?.namedBindings;
    if (decl.importClause?.isTypeOnly || !named || !ts.isNamedImports(named)) continue;
    const elements = named.elements;
    const value = elements.filter((el) => !el.isTypeOnly).map((el) => el.name.text);
    if (!locals.every((local) => value.includes(local))) continue;
    const already = elements.find((el) => (el.propertyName ?? el.name).text === ASSUME_EVENT);
    if (already) return { local: already.name.text };
    if (hasIdentifier(ts, sf, new Set([ASSUME_EVENT]))) return undefined;
    // In order, as the template and Biome keep the names.
    const after = elements.find((el) => el.name.text > ASSUME_EVENT);
    const last = elements.at(-1) as TS.ImportSpecifier;
    const edit = after
      ? { start: after.getStart(sf), end: after.getStart(sf), text: `${ASSUME_EVENT}, ` }
      : { start: last.end, end: last.end, text: `, ${ASSUME_EVENT}` };
    return { local: ASSUME_EVENT, edit };
  }
  let found: { local: string } | undefined;
  const visit = (node: TS.Node): void => {
    if (found) return;
    if (ts.isVariableDeclaration(node) && ts.isObjectBindingPattern(node.name)) {
      const bound = node.name.elements.map((el) => (ts.isIdentifier(el.name) ? el.name.text : ""));
      if (locals.every((local) => bound.includes(local))) {
        const el = node.name.elements.find((e) => {
          const key = e.propertyName ?? e.name;
          return ts.isIdentifier(key) && key.text === ASSUME_EVENT;
        });
        if (el && ts.isIdentifier(el.name)) found = { local: el.name.text };
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

/** The name the file binds `name` to from `from`, if it imports it. */
function importedFrom(ts: Ts, sf: TS.SourceFile, from: string, name: string): string | undefined {
  const bound = bindingsOf(ts, sf, from, name).locals;
  return bound.size > 0 ? ([...bound][0] as string) : undefined;
}

/** `import { name } from "from";` among the file's imports: before the first relative one that sorts after it, else after the last. */
function importEdit(ts: Ts, sf: TS.SourceFile, name: string, from: string): Edit {
  const imports = sf.statements.filter(ts.isImportDeclaration);
  const quote = imports[0] ? (sf.text[imports[0].moduleSpecifier.getStart(sf)] as string) : '"';
  const line = `import { ${name} } from ${quote}${from}${quote};`;
  const specifier = (decl: TS.ImportDeclaration) =>
    ts.isStringLiteral(decl.moduleSpecifier) ? decl.moduleSpecifier.text : "";
  const before = imports.find((decl) => specifier(decl).startsWith(".") && specifier(decl) > from);
  if (before) {
    const at = before.getStart(sf);
    return { start: at, end: at, text: `${line}\n` };
  }
  const last = imports.at(-1);
  if (last) return { start: last.end, end: last.end, text: `\n${line}` };
  return { start: 0, end: 0, text: `${line}\n` };
}

/** Every call in the file of one of `name`'s bindings. */
function callsOf(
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

/** The whitespace before `pos` on its line. */
function indentOf(sf: TS.SourceFile, pos: number): string {
  return sf.text.slice(sf.text.lastIndexOf("\n", pos - 1) + 1, pos);
}
