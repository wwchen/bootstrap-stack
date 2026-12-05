// Connected accounts' imports onto `@wwchen/stack-connections`: `@wwchen/stack/connections` and its `/env` subpath, found with the TypeScript compiler API. A comment or a string that names an old path is never changed; a string that is exactly one is pointed out on every run while it is there.
import type * as TS from "typescript";
import { CONNECTIONS, CONNECTIONS_PKG } from "../modules.ts";
import { type FileChange, movePaths, NO_CHANGE, type Ts } from "../syntax.ts";

/** 0.12's connected-accounts paths, each with the specifier that replaces it. A Map, so no string matches an inherited property name. */
const MOVED = new Map<string, string>([
  [CONNECTIONS, CONNECTIONS_PKG],
  [`${CONNECTIONS}/env`, `${CONNECTIONS_PKG}/env`],
]);

/** Whether a specifier is `@wwchen/stack/connections` or one of its subpaths. */
export const isOldConnectionsPath = (specifier: string) =>
  specifier === CONNECTIONS || specifier.startsWith(`${CONNECTIONS}/`);

/** Moves every module reference (static, dynamic, side-effect, `import type`, `import x = require`, `vi.mock`) off the old connected-accounts paths. */
export function connectionsImportsEdit(ts: Ts, sf: TS.SourceFile, path: string): FileChange {
  if (!sf.text.includes(CONNECTIONS)) return NO_CHANGE;
  return movePaths(ts, sf, path, {
    moved: MOVED,
    isOld: isOldConnectionsPath,
    unknown: (name) =>
      `"${name}" is not a path ${CONNECTIONS_PKG} exports; import it from "${CONNECTIONS_PKG}" or "${CONNECTIONS_PKG}/env"`,
  });
}
