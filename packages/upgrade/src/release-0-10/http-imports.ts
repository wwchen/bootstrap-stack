// `safeNext` and `clientIp` are the stack's own (`@wwchen/stack/http`), not auth's: their imports and re-exports move there, and a declaration that names other auth exports too is split in two.
import type * as TS from "typescript";
import { VI_MODULE_CALLS } from "../suite.ts";
import {
  type Edit,
  type FileChange,
  hasIdentifier,
  NO_CHANGE,
  splitDeclaration,
  type Todo,
  type Ts,
} from "../syntax.ts";

const AUTH = "@wwchen/stack-auth";
const HTTP = "@wwchen/stack/http";
const MOVED = new Set(["clientIp", "safeNext"]);

export function httpImportsEdit(ts: Ts, sf: TS.SourceFile, path: string): FileChange {
  if (!sf.text.includes(AUTH)) return NO_CHANGE;
  const edits: Edit[] = [];
  const todos: Todo[] = [];
  let uses: boolean | undefined;
  /** A form that brings in auth whole: left as it is, and pointed out when the file uses one of the moved names. */
  const whole = (literal: TS.StringLiteralLike) => {
    uses ??= hasIdentifier(ts, sf, MOVED);
    if (!uses) return;
    todos.push({
      pos: literal.getStart(sf),
      say: (line) =>
        `${path}:${line}: "${AUTH}" is imported whole and the file uses safeNext or clientIp; import those from "${HTTP}"`,
    });
  };
  const isAuth = (node: TS.Node | undefined): node is TS.StringLiteralLike =>
    !!node && ts.isStringLiteralLike(node) && node.text === AUTH;

  const visit = (node: TS.Node): void => {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      isAuth(node.moduleSpecifier)
    ) {
      const named = ts.isImportDeclaration(node)
        ? node.importClause?.namedBindings
        : node.exportClause;
      const names =
        named && (ts.isNamedImports(named) || ts.isNamedExports(named))
          ? named.elements.map((el) => (el.propertyName ?? el.name).text)
          : [];
      const exportAll =
        ts.isExportDeclaration(node) && !node.exportClause && !reExportsMoved(ts, sf);
      if (exportAll || names.some((name) => MOVED.has(name))) {
        const split = splitDeclaration(ts, sf, node, MOVED, HTTP, AUTH);
        if (split === "whole") whole(node.moduleSpecifier);
        else edits.push(split);
      } else if (named && (ts.isNamespaceImport(named) || ts.isNamespaceExport(named))) {
        whole(node.moduleSpecifier);
      }
    } else if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference) &&
      isAuth(node.moduleReference.expression)
    ) {
      whole(node.moduleReference.expression);
    } else if (ts.isCallExpression(node) && isAuth(node.arguments[0])) {
      const callee = node.expression;
      const dynamic = callee.kind === ts.SyntaxKind.ImportKeyword;
      const mock =
        ts.isPropertyAccessExpression(callee) &&
        ts.isIdentifier(callee.expression) &&
        callee.expression.text === "vi" &&
        VI_MODULE_CALLS.has(callee.name.text);
      if (dynamic || mock) whole(node.arguments[0]);
    } else if (
      ts.isImportTypeNode(node) &&
      ts.isLiteralTypeNode(node.argument) &&
      isAuth(node.argument.literal)
    ) {
      whole(node.argument.literal);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return { edits, todos };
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
