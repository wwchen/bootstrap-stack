// 0.11's step: the database moves into `@wwchen/stack-db`; package.json alone lists the packages, so `stack.config.ts` holds only their settings; the env and Vitest take the fragments `stack sync` generates; `stack sync` takes over the files the stack owns, as stack.files.json records; `stack sync-blocks` is `stack sync`; and a test that mocks `@/lib/db` around the health route, which reads the database through `@/stack/health`, is pointed out. Each edit is a no-op on an app already moved.
import { AUTH, DB } from "../modules.ts";
import { VITEST_CONFIG } from "../paths.ts";
import type { FileEdit } from "../release-0-10/index.ts";
import { moduleReferences, parse, type Ts } from "../syntax.ts";
import { isOldDbPath } from "./db-imports.ts";
import { envEdit } from "./env.ts";
import { healthMockTodos } from "./health-test.ts";
import { syncBlocksStrings } from "./scripts.ts";
import { authTestEnvEdit, isolateSetupEdit, vitestFragmentsEdit } from "./vitest-config.ts";

export { dbImportsEdit } from "./db-imports.ts";
export { envByHand } from "./env.ts";
export { type OwnedPaths, ownedFiles } from "./owned-files.ts";
export { scriptsEdit } from "./scripts.ts";
export { stackConfigStep } from "./stack-config.ts";

/** Whether the app needs `@wwchen/stack-db`: it lists it, imports 0.10's database paths, has a drizzle-kit config, or needs auth, whose tables are in its database. Only a file that names an old path is parsed. */
export function needsDb(
  ts: Ts,
  sources: ReadonlyMap<string, string>,
  facts: { lists: (pkg: string) => boolean; drizzleConfig: boolean },
): boolean {
  if (facts.lists(DB) || facts.lists(AUTH) || facts.drizzleConfig) return true;
  return [...sources].some(
    ([path, text]) =>
      text.includes("@wwchen/stack/db") &&
      moduleReferences(ts, parse(ts, path, text)).some(({ literal }) => isOldDbPath(literal.text)),
  );
}

/** This release's edits for one source file, in the order they run, each on the file as the one before left it. `lists`: whether the app's package.json lists a package, once the upgrade has added what it needs. */
export function fileEdits(lists: (pkg: string) => boolean, path: string): FileEdit[] {
  return [
    authTestEnvEdit,
    isolateSetupEdit,
    ...(path === VITEST_CONFIG ? [vitestFragmentsEdit] : []),
    envEdit(lists),
    syncBlocksStrings,
    healthMockTodos,
  ];
}
