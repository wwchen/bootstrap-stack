// The app's auth object takes the table that records acting: `betterAuthProvider`'s `tables` gains `assumeEvent` beside the four it lists. It is required, so an app without it fails typecheck. What `createAuth` takes besides is 0.17's step's.
import type * as TS from "typescript";
import {
  bindingsOf,
  callsOf,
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

/** The tables `betterAuthProvider` took before this release, by the names it takes them under. */
const TABLES = ["appUser", "session", "account", "verification"];

/** `assumeEvent` added to each `betterAuthProvider` call's `tables` that lists the four tables by name, and to the import that brings them; whatever it cannot read is said. */
export function authTablesEdit(ts: Ts, sf: TS.SourceFile, path: string): FileChange {
  if (!sf.text.includes("betterAuthProvider")) return NO_CHANGE;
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
