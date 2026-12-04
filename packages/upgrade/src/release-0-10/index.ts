// This release's edits: the app composes its packages in `stack.config.ts`, depends on `@wwchen/stack-infra`, builds its env from fragments, gates `apiHandler`, passes `healthRoute` its checks, gives Vitest auth's test secret, imports `safeNext` and `clientIp` from the stack, and its block files' template comments say there is a block per package. Each edit is a no-op on an app already moved.
import type * as TS from "typescript";
import { AUTH, CONNECTIONS, INFRA, NOTIFY } from "../modules.ts";
import { VITEST_CONFIG } from "../paths.ts";
import { type FileChange, moduleReferences, type Ts } from "../syntax.ts";
import { apiHandlerEdit } from "./api-handler.ts";
import { envEdit, FRAGMENTS, type Fragment } from "./env.ts";
import { healthRouteEdit } from "./health-route.ts";
import { httpImportsEdit } from "./http-imports.ts";
import { vitestConfigEdit } from "./vitest-config.ts";

export { BLOCK_FILE_COMMENTS, blockFileCommentEdit } from "./comments.ts";
export { stackConfig } from "./stack-config.ts";

/** The packages this release adds to the app's dependencies, at the stack's version. */
export const ADDED = [INFRA];

/** What the edits need to know of the whole app. */
export type AppFacts = { dependsOn(name: string): boolean; usesConnections: boolean };

/** Whether a file refers to `@wwchen/stack/connections` (or one of its subpaths) in any form. */
const importsConnections = (ts: Ts, sf: TS.SourceFile): boolean =>
  moduleReferences(ts, sf).some(
    ({ literal }) => literal.text === CONNECTIONS || literal.text.startsWith(`${CONNECTIONS}/`),
  );

/** Whether a file names one of `vars` as an identifier (`env.X`, `{ X }`) or a string (`productionRequired: ["X"]`). */
const namesVariable = (ts: Ts, sf: TS.SourceFile, vars: readonly string[]): boolean => {
  const visit = (node: TS.Node): boolean =>
    ((ts.isIdentifier(node) || ts.isStringLiteralLike(node)) && vars.includes(node.text)) ||
    (ts.forEachChild(node, visit) ?? false);
  return visit(sf);
};

/** The names a file that uses connections has in its text: a cheap test before it is parsed. */
export const CONNECTIONS_NAMES: readonly string[] = [CONNECTIONS, ...FRAGMENTS.connections.vars];

/** Whether a file uses connections: it imports the module, or names a variable its fragment defines, which the core's env defined before this release. */
export const usesConnections = (ts: Ts, sf: TS.SourceFile): boolean =>
  importsConnections(ts, sf) || namesVariable(ts, sf, FRAGMENTS.connections.vars);

/** The fragments the app's env lists: the core's and the database's always, connections' when any file uses it, auth's and notify's when the app depends on them. */
export function fragmentsFor(facts: AppFacts): Fragment[] {
  return [
    FRAGMENTS.core,
    FRAGMENTS.db,
    ...(facts.usesConnections ? [FRAGMENTS.connections] : []),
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
