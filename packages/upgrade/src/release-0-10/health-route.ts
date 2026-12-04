// `healthRoute({ db: D, migrationsFolder: M, token })` becomes `healthRoute({ token, checks: [databaseCheck(D, { migrationsFolder: M })] })`, with `databaseCheck` imported from `@wwchen/stack-db`, where the upgrade moves the app's database imports, or from the file's own import of the database.
import type * as TS from "typescript";
import { DB, NEXT, STACK } from "../modules.ts";
import {
  bindingsOf,
  calls,
  type Edit,
  type FileChange,
  findProperty,
  importsOf,
  NO_CHANGE,
  objectArgument,
  rewriteElements,
  type Todo,
  type Ts,
  valueText,
} from "../syntax.ts";

/** The database's modules: 0.10's, which the upgrade moves before this edit runs, and this release's. */
const DB_MODULES = [`${STACK}/db`, DB];
const BY_HAND =
  "pass checks: [databaseCheck(db, { migrationsFolder })] in place of db and migrationsFolder";

export function healthRouteEdit(ts: Ts, sf: TS.SourceFile, path: string): FileChange {
  const bindings = bindingsOf(ts, sf, NEXT, "healthRoute");
  if (bindings.locals.size + bindings.namespaces.size === 0) return NO_CHANGE;
  const edits: Edit[] = [];
  const todos: Todo[] = [];
  const todo = (node: TS.Node, what: string) =>
    todos.push({ pos: node.getStart(sf), say: (line) => `${path}:${line}: ${what}` });
  const checks = DB_MODULES.map((module) => bindingsOf(ts, sf, module, "databaseCheck"));
  let local = checks.flatMap((check) => [...check.locals])[0];
  const bound = local !== undefined;

  const seen = new Set<TS.ObjectLiteralExpression>();
  const visit = (node: TS.Node): void => {
    if (ts.isCallExpression(node) && calls(ts, node, "healthRoute", bindings)) {
      const options = objectArgument(ts, sf, node.arguments[0]);
      if (!options) {
        todo(
          node,
          `healthRoute's options are not an object literal the upgrade can read; ${BY_HAND}`,
        );
      } else if (!seen.has(options)) {
        // A `const` of options several calls share is rewritten once.
        seen.add(options);
        const db = findProperty(ts, options, "db");
        const folder = findProperty(ts, options, "migrationsFolder");
        if (!db) {
          if (folder) todo(node, `healthRoute has migrationsFolder without db; ${BY_HAND}`);
        } else if (findProperty(ts, options, "checks")) {
          todo(node, `healthRoute has both db and checks; ${BY_HAND}`);
        } else {
          local ??= "databaseCheck";
          const folderArg = !folder
            ? ""
            : ts.isShorthandPropertyAssignment(folder)
              ? ", { migrationsFolder }"
              : `, { migrationsFolder: ${valueText(ts, sf, folder)} }`;
          const change = rewriteElements(ts, sf, options, {
            map: (prop) => (prop === db || prop === folder ? null : prop.getText(sf)),
            append: [`checks: [${local}(${valueText(ts, sf, db)}${folderArg})]`],
          });
          if (change) edits.push(...change);
          else todo(node, `the upgrade cannot lay out healthRoute's options; ${BY_HAND}`);
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  if (edits.length > 0 && !bound) edits.push(importCheck(ts, sf));
  return { edits, todos };
}

/** `databaseCheck` added to the file's import of the database, or a new import of `@wwchen/stack-db` above the stack's `next` import. */
function importCheck(ts: Ts, sf: TS.SourceFile): Edit {
  const named = DB_MODULES.flatMap((module) => importsOf(ts, sf, module))
    .map((decl) => decl.importClause)
    .find(
      (clause) =>
        !clause?.isTypeOnly && clause?.namedBindings && ts.isNamedImports(clause.namedBindings),
    )?.namedBindings as TS.NamedImports | undefined;
  const last = named?.elements.at(-1);
  if (last) return { start: last.end, end: last.end, text: ", databaseCheck" };
  const next = importsOf(ts, sf, NEXT)[0] as TS.ImportDeclaration;
  const literal = next.moduleSpecifier as TS.StringLiteral;
  const quote = sf.text[literal.getStart(sf)] as string;
  const at = next.getStart(sf);
  return { start: at, end: at, text: `import { databaseCheck } from ${quote}${DB}${quote};\n` };
}
