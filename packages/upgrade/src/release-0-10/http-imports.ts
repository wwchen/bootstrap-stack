// `safeNext` and `clientIp` are the stack's own (`@wwchen/stack/http`), not auth's: their imports and re-exports move there, and a declaration that names other auth exports too is split in two.
import type * as TS from "typescript";
import { AUTH, STACK } from "../modules.ts";
import {
  type Edit,
  type FileChange,
  hasIdentifier,
  moduleReferences,
  NO_CHANGE,
  splitDeclaration,
  type Todo,
  type Ts,
} from "../syntax.ts";

const HTTP = `${STACK}/http`;
const MOVED = new Set(["clientIp", "safeNext"]);

export function httpImportsEdit(ts: Ts, sf: TS.SourceFile, path: string): FileChange {
  if (!sf.text.includes(AUTH)) return NO_CHANGE;
  const edits: Edit[] = [];
  const todos: Todo[] = [];
  const names = namespaceNames(ts, sf);
  /**
   * A form that brings in auth whole: left as it is. A namespace that the file reads a moved name through is still to change; any other whole form (`import()`, `vi.mock`, a type query) cannot be told from one an app keeps on purpose, so it is pointed out only on a run that changes the app (a mock here can stop matching the module a moved import elsewhere now loads) and only when the file mentions a moved name.
   */
  const whole = (literal: TS.StringLiteralLike, namespace?: string) => {
    const through = namespace !== undefined && readsMoved(ts, sf, namespace);
    if (!through && (namespace !== undefined || !hasIdentifier(ts, sf, MOVED))) return;
    todos.push({
      pos: literal.getStart(sf),
      whileChanging: !through,
      say: (line) =>
        `${path}:${line}: "${AUTH}" is imported whole and the file uses safeNext or clientIp; import those from "${HTTP}"`,
    });
  };

  for (const { literal, declaration } of moduleReferences(ts, sf)) {
    if (literal.text !== AUTH) continue;
    if (!declaration) {
      whole(literal, names.get(literal));
      continue;
    }
    const named = ts.isImportDeclaration(declaration)
      ? declaration.importClause?.namedBindings
      : declaration.exportClause;
    const listed =
      named && (ts.isNamedImports(named) || ts.isNamedExports(named))
        ? named.elements.map((el) => (el.propertyName ?? el.name).text)
        : [];
    const exportAll =
      ts.isExportDeclaration(declaration) && !declaration.exportClause && !reExportsMoved(ts, sf);
    if (exportAll || listed.some((name) => MOVED.has(name))) {
      const split = splitDeclaration(ts, sf, declaration, MOVED, HTTP, AUTH);
      if (split === "whole") whole(literal, names.get(literal));
      else edits.push(split);
    } else if (named && (ts.isNamespaceImport(named) || ts.isNamespaceExport(named))) {
      whole(literal, ts.isNamespaceImport(named) ? named.name.text : undefined);
    }
  }
  return { edits, todos };
}

/** The name an `import x = require("…")` binds, by its specifier. */
function namespaceNames(ts: Ts, sf: TS.SourceFile): Map<TS.Node, string> {
  const names = new Map<TS.Node, string>();
  for (const s of sf.statements) {
    if (ts.isImportEqualsDeclaration(s) && ts.isExternalModuleReference(s.moduleReference)) {
      names.set(s.moduleReference.expression, s.name.text);
    }
  }
  return names;
}

/** Whether the file reads a moved name through `namespace` (`ns.safeNext`). */
function readsMoved(ts: Ts, sf: TS.SourceFile, namespace: string): boolean {
  const visit = (node: TS.Node): boolean =>
    (ts.isPropertyAccessExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === namespace &&
      MOVED.has(node.name.text)) ||
    (ts.forEachChild(node, visit) ?? false);
  return visit(sf);
}

/** Whether the file re-exports both moved names from `@wwchen/stack/http`, as an `export *` of auth splits into. */
function reExportsMoved(ts: Ts, sf: TS.SourceFile): boolean {
  const names = sf.statements.flatMap((s) =>
    ts.isExportDeclaration(s) &&
    s.moduleSpecifier &&
    ts.isStringLiteral(s.moduleSpecifier) &&
    s.moduleSpecifier.text === HTTP &&
    s.exportClause &&
    ts.isNamedExports(s.exportClause)
      ? s.exportClause.elements.map((el) => el.name.text)
      : [],
  );
  return [...MOVED].every((name) => names.includes(name));
}
