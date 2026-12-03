// This release's edits: the app composes its packages in `stack.config.ts`, depends on `@wwchen/stack-infra`, builds its env from fragments, gates `apiHandler`, passes `healthRoute` its checks, gives Vitest auth's test secret, and imports `safeNext` and `clientIp` from the stack. Each edit is a no-op on an app already moved.
import type * as TS from "typescript";
import { AUTH, NOTIFY } from "../suite.ts";
import type { FileChange, Ts } from "../syntax.ts";
import { apiHandlerEdit } from "./api-handler.ts";
import { envEdit, FRAGMENTS, type Fragment } from "./env.ts";
import { healthRouteEdit } from "./health-route.ts";
import { httpImportsEdit } from "./http-imports.ts";
import { VITEST_CONFIG, vitestConfigEdit } from "./vitest-config.ts";

export { STACK_CONFIG, stackConfig } from "./stack-config.ts";

export const INFRA = "@wwchen/stack-infra";
/** The packages this release adds to the app's dependencies, at the stack's version. */
export const ADDED = [INFRA];

/** What the edits need to know of the whole app. */
export type AppFacts = { dependsOn(name: string): boolean; importsConnections: boolean };

/** Whether a file imports `@wwchen/stack/connections` (or one of its subpaths), statically or on call. */
export function importsConnections(ts: Ts, sf: TS.SourceFile): boolean {
  const isConnections = (node: TS.Node | undefined) =>
    !!node && ts.isStringLiteralLike(node) && /^@wwchen\/stack\/connections(\/|$)/.test(node.text);
  const visit = (node: TS.Node): boolean =>
    ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      isConnections(node.moduleSpecifier)) ||
    (ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      isConnections(node.arguments[0])) ||
    (ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference) &&
      isConnections(node.moduleReference.expression)) ||
    (ts.forEachChild(node, visit) ?? false);
  return visit(sf);
}

/** The fragments the app's env lists: the core's and the database's always, connections' when any file imports it, auth's and notify's when the app depends on them. */
export function fragmentsFor(facts: AppFacts): Fragment[] {
  return [
    FRAGMENTS.core,
    FRAGMENTS.db,
    ...(facts.importsConnections ? [FRAGMENTS.connections] : []),
    ...(facts.dependsOn(AUTH) ? [FRAGMENTS.auth] : []),
    ...(facts.dependsOn(NOTIFY) ? [FRAGMENTS.notify] : []),
  ];
}

export type FileEdit = (ts: Ts, sf: TS.SourceFile, path: string) => FileChange;

/** The edits for one source file, in the order they run, each on the file as the one before left it. */
export function fileEdits(facts: AppFacts, path: string): FileEdit[] {
  return [
    httpImportsEdit,
    envEdit(fragmentsFor(facts)),
    apiHandlerEdit,
    healthRouteEdit,
    ...(path === VITEST_CONFIG && facts.dependsOn(AUTH) ? [vitestConfigEdit] : []),
  ];
}
