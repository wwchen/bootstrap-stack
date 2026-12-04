// The health route reaches the database only through the checks `@/stack/health` gives it, and never imports `@/lib/db`. A test that mocks `@/lib/db` around the route, to show the route leaves the database alone without a token or to point it at a test database, no longer tests the route; each such mock is pointed out, with what to do instead, on every run while it is there.
import type * as TS from "typescript";
import { type FileChange, moduleReferences, NO_CHANGE, type Todo, type Ts } from "../syntax.ts";

const ROUTE = "@/app/api/health/route";
const DB = "@/lib/db";
const CHECKS = "@/stack/health";

/** Whether `literal` is the module a `vi.mock` or `vi.doMock` call names. */
function isMock(ts: Ts, literal: TS.Node): boolean {
  const call = literal.parent;
  if (!call || !ts.isCallExpression(call)) return false;
  const callee = call.expression;
  return (
    ts.isPropertyAccessExpression(callee) &&
    ts.isIdentifier(callee.expression) &&
    callee.expression.text === "vi" &&
    (callee.name.text === "mock" || callee.name.text === "doMock")
  );
}

/** The function `node` runs in, or the file. */
function scopeOf(ts: Ts, node: TS.Node): TS.Node {
  let at = node.parent;
  while (at && !ts.isFunctionLike(at) && !ts.isSourceFile(at)) at = at.parent;
  return at ?? node.getSourceFile();
}

const within = (scope: TS.Node, node: TS.Node) => scope.pos <= node.pos && node.end <= scope.end;

/** Each mock of `@/lib/db` whose function (or file) imports the health route without mocking `@/stack/health` there too. */
export function healthMockTodos(ts: Ts, sf: TS.SourceFile, path: string): FileChange {
  if (!sf.text.includes(ROUTE) || !sf.text.includes(DB)) return NO_CHANGE;
  const refs = moduleReferences(ts, sf).map(({ literal }) => literal);
  const routes = refs.filter((literal) => literal.text === ROUTE && !isMock(ts, literal));
  const mocks = (module: string) =>
    refs.filter((literal) => literal.text === module && isMock(ts, literal));
  const checked = mocks(CHECKS).map((literal) => scopeOf(ts, literal));
  const todos: Todo[] = mocks(DB)
    .filter((mock) => {
      const scope = scopeOf(ts, mock);
      return routes.some(
        (route) => within(scope, route) && !checked.some((done) => within(done, route)),
      );
    })
    .map((mock) => ({
      pos: (mock.parent as TS.CallExpression).getStart(sf),
      say: (line: number) =>
        `${path}:${line}: the health route runs its checks from ${CHECKS} and never imports ${DB}, so this mock does not reach it: to keep the route off the database, mock ${CHECKS}'s healthChecks, as the template's tests/integration/routes.test.ts does; to point its check at a test database, set DATABASE_URL`,
    }));
  return { edits: [], todos };
}
