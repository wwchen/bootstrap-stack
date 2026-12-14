// The app's schema exports sign-in's `assumeEvent` table, the record of admins acting as users: `export const { appUser, session, account, verification } = authTables()` gains `assumeEvent`, so `stack db:upgrade` generates the table. The session's acting columns need nothing: the session table is already exported.
import type * as TS from "typescript";
import { AUTH } from "../modules.ts";
import { bindingsOf, calls, type Edit, type FileChange, NO_CHANGE, type Ts } from "../syntax.ts";

/** The module `authTables` comes from. */
export const BETTER_AUTH = `${AUTH}/better-auth`;
/** The table this release adds to `authTables()`. */
export const ASSUME_EVENT = "assumeEvent";

/** Each `const { … } = authTables()` that names its tables without `assumeEvent` gains it, last. */
export function schemaAssumeEdit(ts: Ts, sf: TS.SourceFile): FileChange {
  if (!sf.text.includes("authTables")) return NO_CHANGE;
  const authTables = bindingsOf(ts, sf, BETTER_AUTH, "authTables");
  if (authTables.locals.size + authTables.namespaces.size === 0) return NO_CHANGE;
  const edits: Edit[] = [];
  const visit = (node: TS.Node): void => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isObjectBindingPattern(node.name) &&
      node.initializer &&
      ts.isCallExpression(node.initializer) &&
      calls(ts, node.initializer, "authTables", authTables)
    ) {
      const edit = addElement(ts, sf, node.name);
      if (edit) edits.push(edit);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return { edits, todos: [] };
}

/** `assumeEvent` added after a pattern's last element, unless it names the table already or ends with a rest element, which holds it. */
function addElement(ts: Ts, sf: TS.SourceFile, pattern: TS.ObjectBindingPattern): Edit | undefined {
  const elements = pattern.elements;
  const last = elements.at(-1);
  if (!last || last.dotDotDotToken) return undefined;
  const names = (el: TS.BindingElement) => {
    const name = el.propertyName ?? el.name;
    return ts.isIdentifier(name) || ts.isStringLiteral(name) ? name.text : undefined;
  };
  if (elements.some((el) => names(el) === ASSUME_EVENT)) return undefined;
  const text = sf.text;
  if (!elements.hasTrailingComma)
    return { start: last.end, end: last.end, text: `, ${ASSUME_EVENT}` };
  const comma = text.indexOf(",", last.end) + 1;
  if (!text.slice(pattern.getStart(sf), pattern.end).includes("\n")) {
    return { start: comma, end: comma, text: ` ${ASSUME_EVENT},` };
  }
  // One element a line: the new one on a line of its own, at the last one's indent.
  const start = last.getStart(sf);
  const indent = text.slice(text.lastIndexOf("\n", start - 1) + 1, start);
  return { start: comma, end: comma, text: `\n${indent}${ASSUME_EVENT},` };
}
