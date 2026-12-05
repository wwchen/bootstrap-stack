// The app's env takes the generated `fragments` (`src/stack/env.ts`, which `stack sync` writes from the packages package.json lists): 0.10's `defineEnv({ fragments: [coreEnv, dbEnv, …] })` lists `fragments`, followed by any fragment of the app's own, and its schema drops ALLOW_REMOTE_DATABASE and ENV_FILE, which `dbEnv` defines in this release. A list that names only some of the packages' fragments is the app's choice, and is left as it is.
import { posix } from "node:path";
import type * as TS from "typescript";
import {
  AUTH,
  AUTH_ENV,
  CONNECTIONS,
  CONNECTIONS_PKG,
  DB,
  ENV,
  NOTIFY,
  STACK,
} from "../modules.ts";
import { GENERATED_ENV } from "../paths.ts";
import {
  ENV_COMMENT,
  type TemplateComment,
  templateCommentEdits,
} from "../release-0-10/comments.ts";
import {
  bindingsOf,
  calls,
  type Edit,
  type FileChange,
  findProperty,
  NO_CHANGE,
  propertyName,
  propertyValue,
  rewriteElements,
  type Todo,
  type Ts,
} from "../syntax.ts";

/** Each package's fragment as an app imports it, from 0.10's module or this release's. */
const PACKAGE_FRAGMENTS: readonly { name: string; from: readonly string[]; pkg: string }[] = [
  { name: "coreEnv", from: [ENV], pkg: STACK },
  { name: "dbEnv", from: [`${STACK}/db/env`, `${DB}/env`], pkg: DB },
  { name: "authEnv", from: [AUTH_ENV], pkg: AUTH },
  { name: "notifyEnv", from: [NOTIFY], pkg: NOTIFY },
  {
    name: "connectionsEnv",
    from: [`${CONNECTIONS}/env`, `${CONNECTIONS_PKG}/env`],
    pkg: CONNECTIONS_PKG,
  },
];
const GENERATED = "fragments";
/** The variables `dbEnv` defines in this release that 0.10's template defined in the app's own schema: local tooling's opt-ins to a remote database. */
export const DB_TOOLING_VARS: readonly string[] = ["ALLOW_REMOTE_DATABASE", "ENV_FILE"];

/** `src/lib/env.ts`'s comment on the app's `defineEnv` call. */
export const ENV_COMMENT_0_11: TemplateComment = {
  earlier: [ENV_COMMENT.template],
  template:
    "/**\n * Each composed package's variables (the generated `fragments`) plus this app's own. Add a variable to `schema` (and `.env.example`, outside the stack's blocks); add it to `productionRequired` if production cannot run without it.\n */",
};

/** The generated module's specifier from a file at `path`: relative, with `.ts`. */
export function generatedFrom(path: string): string {
  const to = posix.relative(posix.dirname(path), GENERATED_ENV);
  return to.startsWith("../") ? to : `./${to}`;
}

/** Whether a specifier in a file at `path` names the generated module: relative, or through the `@/` alias. */
export function isGenerated(path: string, specifier: string): boolean {
  const target = GENERATED_ENV.replace(/\.ts$/, "");
  const bare = specifier.replace(/\.[jt]s$/, "");
  if (bare.startsWith("@/")) return `src/${bare.slice(2)}` === target;
  return bare.startsWith(".") && posix.join(posix.dirname(path), bare) === target;
}

/** The env the edit leaves, worded for a line that asks a person to write it. */
export const envByHand = (path: string) =>
  `defineEnv({ ${GENERATED}, schema: { …the app's own } }), with \`${GENERATED}\` imported from "${generatedFrom(path)}",`;

/** The rewrite of each `defineEnv` call's fragments in a file, and of its schema where the call lists the database's fragment. `lists`: whether the app's package.json lists a package. */
export function envEdit(lists: (pkg: string) => boolean) {
  const listed = PACKAGE_FRAGMENTS.filter((f) => f.pkg === STACK || lists(f.pkg));
  return (ts: Ts, sf: TS.SourceFile, path: string): FileChange => {
    if (!sf.text.includes("defineEnv")) return NO_CHANGE;
    const defineEnv = bindingsOf(ts, sf, ENV, "defineEnv");
    if (defineEnv.locals.size + defineEnv.namespaces.size === 0) return NO_CHANGE;

    // Each local name the file binds a package's fragment to, and the generated `fragments`.
    const bound = new Map<string, (typeof PACKAGE_FRAGMENTS)[number]>();
    let generated: string | undefined;
    const imports = sf.statements.filter(ts.isImportDeclaration);
    for (const decl of imports) {
      const bindings = decl.importClause?.namedBindings;
      if (!bindings || !ts.isNamedImports(bindings) || !ts.isStringLiteral(decl.moduleSpecifier))
        continue;
      const from = decl.moduleSpecifier.text;
      for (const el of bindings.elements) {
        const name = (el.propertyName ?? el.name).text;
        const fragment = PACKAGE_FRAGMENTS.find((f) => f.name === name && f.from.includes(from));
        if (fragment) bound.set(el.name.text, fragment);
        if (name === GENERATED && isGenerated(path, from)) generated = el.name.text;
      }
    }

    const found: TS.CallExpression[] = [];
    const visit = (node: TS.Node): void => {
      if (ts.isCallExpression(node) && calls(ts, node, "defineEnv", defineEnv)) found.push(node);
      ts.forEachChild(node, visit);
    };
    visit(sf);

    const edits: Edit[] = [];
    const todos: Todo[] = [];
    const removed: TS.Node[] = [];
    const rewritten: TS.CallExpression[] = [];
    const at = (node: TS.Node, say: (line: number) => string) =>
      todos.push({ pos: node.getStart(sf), say });
    const isBound = (el: TS.Node) => ts.isIdentifier(el) && bound.has(el.text);
    const spreadsGenerated = (el: TS.Node) =>
      generated !== undefined &&
      ts.isSpreadElement(el) &&
      ts.isIdentifier(el.expression) &&
      el.expression.text === generated;

    for (const call of found) {
      const options = call.arguments[0];
      if (!options || !ts.isObjectLiteralExpression(options)) continue;
      const prop = findProperty(ts, options, GENERATED);
      let listsDb = false;
      if (prop && ts.isShorthandPropertyAssignment(prop)) {
        listsDb = generated === GENERATED && lists(DB);
      } else if (prop) {
        const value = propertyValue(ts, prop);
        if (value && ts.isIdentifier(value) && value.text === generated) {
          listsDb = lists(DB);
        } else if (value && ts.isArrayLiteralExpression(value)) {
          const elements = [...value.elements];
          const named = elements.filter(isBound) as TS.Identifier[];
          const names = new Set(named.map((el) => (bound.get(el.text) as { name: string }).name));
          const every =
            names.size === listed.length &&
            listed.every((f) => names.has(f.name)) &&
            named.length === names.size;
          if (elements.some(spreadsGenerated)) {
            listsDb = lists(DB) || names.has("dbEnv");
          } else if (every) {
            const kept = elements.filter((el) => !isBound(el)).map((el) => el.getText(sf));
            const local = generated ?? GENERATED;
            const whole = local === GENERATED ? GENERATED : `${GENERATED}: ${local}`;
            edits.push({
              start: prop.getStart(sf),
              end: prop.end,
              text: kept.length === 0 ? whole : `${GENERATED}: [...${local}, ${kept.join(", ")}]`,
            });
            removed.push(...named);
            rewritten.push(call);
            listsDb = lists(DB);
          } else {
            listsDb = names.has("dbEnv");
          }
        } else if (value && [...bound.values()].some((f) => f.pkg !== CONNECTIONS_PKG)) {
          // A file that binds connections' fragment alone hears of its list from 0.13's edit, which says why that one matters.
          at(
            prop,
            (line) =>
              `${path}:${line}: defineEnv's fragments is not a list the upgrade can read; make it the generated \`${GENERATED}\`, imported from "${generatedFrom(path)}", followed by any fragment of the app's own`,
          );
        }
      }
      if (listsDb) edits.push(...schemaEdits(ts, sf, options, removed));
    }
    if (edits.length === 0) return { edits, todos };

    // The import of `fragments`, once the file lists it, beside defineEnv's import, which stays.
    if (rewritten.length > 0 && generated === undefined) {
      const clash = namesGenerated(ts, sf);
      if (clash) {
        return {
          edits: [],
          todos: [
            {
              pos: clash.getStart(sf),
              say: (line) =>
                `${path}:${line}: the file already names ${GENERATED}; move defineEnv onto ${envByHand(path)} by hand`,
            },
          ],
        };
      }
      // The declaration that binds defineEnv: it is used, so no edit drops it.
      const anchor = imports.find((decl) => {
        const bindings = decl.importClause?.namedBindings;
        return (
          ts.isStringLiteral(decl.moduleSpecifier) &&
          decl.moduleSpecifier.text === ENV &&
          !!bindings &&
          (ts.isNamespaceImport(bindings) ||
            bindings.elements.some((el) => (el.propertyName ?? el.name).text === "defineEnv"))
        );
      }) as TS.ImportDeclaration;
      const quote = sf.text[anchor.moduleSpecifier.getStart(sf)] as string;
      edits.push({
        start: anchor.end,
        end: anchor.end,
        text: `\nimport { ${GENERATED} } from ${quote}${generatedFrom(path)}${quote};`,
      });
    }
    edits.push(...unusedImportEdits(ts, sf, removed));
    // The template's comment on the call says each package gives its fragment; the generated module lists them.
    const comment = templateCommentEdits(ts, sf, path, rewritten, ENV_COMMENT_0_11);
    return { edits: [...edits, ...comment.edits], todos: [...todos, ...comment.todos] };
  };
}

/** The edits that drop the database's tooling variables from the call's own schema, with the comment lines above each; the schema is left `{}` when nothing else is in it. Each property dropped goes into `removed`. */
function schemaEdits(
  ts: Ts,
  sf: TS.SourceFile,
  options: TS.ObjectLiteralExpression,
  removed: TS.Node[],
): Edit[] {
  const schema = findProperty(ts, options, "schema");
  const value = schema && propertyValue(ts, schema);
  if (!value || !ts.isObjectLiteralExpression(value)) return [];
  const drop = value.properties.filter((p) => {
    const name = propertyName(ts, p);
    return name !== undefined && DB_TOOLING_VARS.includes(name);
  });
  if (drop.length === 0) return [];
  removed.push(...drop);
  if (drop.length === value.properties.length) {
    return [{ start: value.getStart(sf), end: value.end, text: "{}" }];
  }
  const edits = rewriteElements(ts, sf, value, {
    map: (p) => (drop.includes(p as TS.ObjectLiteralElementLike) ? null : p.getText(sf)),
  });
  if (!edits) return [];
  // A comment on its own lines above a dropped property is about it.
  for (const prop of drop) {
    const own = (ts.getLeadingCommentRanges(sf.text, prop.getFullStart()) ?? []).filter((range) =>
      /^\s*$/.test(sf.text.slice(sf.text.lastIndexOf("\n", range.pos - 1) + 1, range.pos)),
    );
    const [first] = own;
    if (!first) continue;
    const start = sf.text.lastIndexOf("\n", first.pos - 1) + 1;
    const end = sf.text.lastIndexOf("\n", prop.getStart(sf) - 1) + 1;
    if (end > start) edits.push({ start, end, text: "" });
  }
  return edits;
}

/** The first identifier the file names `fragments` with, outside a property's name: a binding an import of the generated `fragments` would clash with. */
export function namesGenerated(ts: Ts, sf: TS.SourceFile): TS.Node | undefined {
  const visit = (node: TS.Node): TS.Node | undefined => {
    if (
      ts.isIdentifier(node) &&
      node.text === GENERATED &&
      !(ts.isPropertyAssignment(node.parent) && node.parent.name === node)
    ) {
      return node;
    }
    return ts.forEachChild(node, visit);
  };
  return visit(sf);
}

/** The edits that drop each import binding left unused once `removed` is gone: a name dropped from its braces, or the whole declaration when it binds nothing else. */
export function unusedImportEdits(ts: Ts, sf: TS.SourceFile, removed: TS.Node[]): Edit[] {
  const gone = (node: TS.Node) => removed.some((r) => node.pos >= r.pos && node.end <= r.end);
  const uses = new Map<string, number>();
  const candidates = new Set<string>();
  const visit = (node: TS.Node): void => {
    if (ts.isImportDeclaration(node)) return;
    if (ts.isIdentifier(node)) {
      if (gone(node)) candidates.add(node.text);
      else uses.set(node.text, (uses.get(node.text) ?? 0) + 1);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  const edits: Edit[] = [];
  for (const decl of sf.statements.filter(ts.isImportDeclaration)) {
    const clause = decl.importClause;
    const bindings = clause?.namedBindings;
    if (!clause || !bindings || !ts.isNamedImports(bindings)) continue;
    const unused = (el: TS.ImportSpecifier) =>
      candidates.has(el.name.text) && !uses.has(el.name.text);
    const kept = bindings.elements.filter((el) => !unused(el));
    if (kept.length === bindings.elements.length) continue;
    if (kept.length > 0 || clause.name) {
      const names = kept.map((el) => el.getText(sf)).join(", ");
      edits.push(
        kept.length > 0
          ? { start: bindings.getStart(sf), end: bindings.end, text: `{ ${names} }` }
          : { start: (clause.name as TS.Identifier).end, end: bindings.end, text: "" },
      );
      continue;
    }
    const end = sf.text[decl.end] === "\n" ? decl.end + 1 : decl.end;
    edits.push({ start: decl.getStart(sf), end, text: "" });
  }
  return edits;
}
