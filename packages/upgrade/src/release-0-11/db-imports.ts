// The database's imports onto `@wwchen/stack-db`: `@wwchen/stack/db` and its `/env`, `/branches` and `/testing` subpaths, found with the TypeScript compiler API. A comment or a string that names an old path is never changed; a string that is exactly one is pointed out on every run while it is there.
import type * as TS from "typescript";
import { DB, STACK } from "../modules.ts";
import { type FileChange, movePaths, NO_CHANGE, type Ts } from "../syntax.ts";

const OLD_DB = `${STACK}/db`;
/** 0.10's database paths, each with the specifier that replaces it. A Map, so no string matches an inherited property name. */
const MOVED = new Map<string, string>([
  [OLD_DB, DB],
  [`${OLD_DB}/env`, `${DB}/env`],
  [`${OLD_DB}/branches`, `${DB}/branches`],
  [`${OLD_DB}/testing`, `${DB}/testing`],
]);
/** 0.10's Vitest setup file that isolated a test run from `.env`, which has no successor: the preset gives each package's test values from the generated fragments. */
export const ISOLATE = `${OLD_DB}/testing/isolate`;
const ISOLATE_GONE = `is not in this release: the stack's Vitest preset gives each package's test values from the generated fragments, the database's closed-port DATABASE_URL among them, once vitest.config.ts passes them (\`stackVitestConfig(…, { fragments })\`); remove it`;

/** The specifier that replaces an old database path, or undefined for any other. */
export const movedDbPath = (specifier: string): string | undefined => MOVED.get(specifier);

/** Whether a specifier is `@wwchen/stack/db` or one of its subpaths. */
export const isOldDbPath = (specifier: string) =>
  specifier === OLD_DB || specifier.startsWith(`${OLD_DB}/`);

/** Moves every module reference (static, dynamic, `import type`, `import x = require`, `vi.mock`) off the old database paths. */
export function dbImportsEdit(ts: Ts, sf: TS.SourceFile, path: string): FileChange {
  if (!sf.text.includes(OLD_DB)) return NO_CHANGE;
  return movePaths(ts, sf, path, {
    moved: MOVED,
    isOld: isOldDbPath,
    unknown: (name) =>
      name === ISOLATE
        ? `"${ISOLATE}" ${ISOLATE_GONE}`
        : `"${name}" is not a path ${STACK} or ${DB} exports; import it from "${DB}" or one of its subpaths (/env, /branches, /testing)`,
  });
}
