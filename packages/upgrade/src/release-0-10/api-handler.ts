// `apiHandler({ auth: X, admin: Y, …rest }, fn)` becomes `apiHandler({ gate: X.gate({ admin: Y }), …rest }, fn)`, in any file; without `admin`, `X.gate()`.
import type * as TS from "typescript";
import { NEXT } from "../modules.ts";
import {
  bindingsOf,
  calls,
  type Edit,
  type FileChange,
  findProperty,
  memberBase,
  NO_CHANGE,
  objectArgument,
  rewriteElements,
  type Todo,
  type Ts,
  valueText,
} from "../syntax.ts";

const BY_HAND = "pass gate: <auth>.gate({ admin }) in place of auth and admin";

export function apiHandlerEdit(ts: Ts, sf: TS.SourceFile, path: string): FileChange {
  const bindings = bindingsOf(ts, sf, NEXT, "apiHandler");
  if (bindings.locals.size + bindings.namespaces.size === 0) return NO_CHANGE;
  const edits: Edit[] = [];
  const todos: Todo[] = [];
  const todo = (node: TS.Node, what: string) =>
    todos.push({ pos: node.getStart(sf), say: (line) => `${path}:${line}: ${what}` });

  const seen = new Set<TS.ObjectLiteralExpression>();
  const visit = (node: TS.Node): void => {
    if (ts.isCallExpression(node) && calls(ts, node, "apiHandler", bindings)) {
      const options = objectArgument(ts, sf, node.arguments[0]);
      if (!options) {
        todo(
          node,
          `apiHandler's options are not an object literal the upgrade can read; ${BY_HAND}`,
        );
      } else if (!seen.has(options)) {
        // A `const` of options several calls share is rewritten once.
        seen.add(options);
        const change = rewrite(ts, sf, options);
        if (typeof change === "string") todo(node, `${change}; ${BY_HAND}`);
        else edits.push(...change);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return { edits, todos };
}

/** The edits that move one call's options onto a gate, or why it is left for a person. */
function rewrite(ts: Ts, sf: TS.SourceFile, options: TS.ObjectLiteralExpression): Edit[] | string {
  const auth = findProperty(ts, options, "auth");
  const admin = findProperty(ts, options, "admin");
  const gate = findProperty(ts, options, "gate");
  const spread = options.properties.find((p) => ts.isSpreadAssignment(p));
  if (!auth) {
    if (admin) return "apiHandler has admin without auth";
    if (!gate && spread)
      return `apiHandler's options spread ${spread.getText(sf)}, which may hold auth and admin`;
    return [];
  }
  if (gate) return "apiHandler has both auth and gate";
  if (!ts.isPropertyAssignment(auth) && !ts.isShorthandPropertyAssignment(auth)) {
    return "apiHandler's auth is not a plain property";
  }
  const base = ts.isPropertyAssignment(auth)
    ? memberBase(ts, sf, auth.initializer)
    : auth.name.getText(sf);
  const adminArg = !admin
    ? ""
    : ts.isShorthandPropertyAssignment(admin)
      ? "{ admin }"
      : `{ admin: ${valueText(ts, sf, admin)} }`;
  const edits = rewriteElements(ts, sf, options, {
    map: (prop) =>
      prop === auth ? `gate: ${base}.gate(${adminArg})` : prop === admin ? null : prop.getText(sf),
  });
  return edits ?? "the upgrade cannot lay out apiHandler's options";
}
