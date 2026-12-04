// The database's imports onto `@wwchen/stack-db`: `@wwchen/stack/db` and its `/env`, `/branches` and `/testing` subpaths, found with the TypeScript compiler API. A comment or a string that names an old path is never changed; a string that is exactly one is pointed out on every run while it is there.
import type * as TS from "typescript";
import { DB, STACK } from "../modules.ts";
import { type Edit, type FileChange, moduleReferences, type Todo, type Ts } from "../syntax.ts";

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
  if (!sf.text.includes(OLD_DB)) return { edits: [], todos: [] };
  const edits: Edit[] = [];
  const todos: Todo[] = [];
  const references = moduleReferences(ts, sf);
  for (const { literal } of references) {
    if (!isOldDbPath(literal.text)) continue;
    const to = MOVED.get(literal.text);
    if (to) {
      edits.push({ start: literal.getStart(sf) + 1, end: literal.end - 1, text: to });
      continue;
    }
    const { text: name } = literal;
    todos.push({
      pos: literal.getStart(sf),
      say: (line) =>
        name === ISOLATE
          ? `${path}:${line}: "${ISOLATE}" ${ISOLATE_GONE}`
          : `${path}:${line}: "${name}" is not a path ${STACK} or ${DB} exports; import it from "${DB}" or one of its subpaths (/env, /branches, /testing)`,
    });
  }

  // A string that is exactly an old path may name the module (a path built for `import()`, a mock's name), and no old path resolves in this release.
  const specifiers = new Set<TS.Node>(references.map((r) => r.literal));
  const visit = (node: TS.Node): void => {
    if (ts.isStringLiteralLike(node) && !specifiers.has(node) && MOVED.has(node.text)) {
      const { text: name } = node;
      todos.push({
        pos: node.getStart(sf),
        say: (line) =>
          `${path}:${line}: a string names "${name}" outside an import, a path ${STACK} does not export; if it names the module, change it to "${MOVED.get(name)}"`,
      });
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return { edits, todos };
}
