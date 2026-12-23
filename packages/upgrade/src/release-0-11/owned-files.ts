// The files a package owns in this release, which `stack sync` writes whole: an app's file at such a path that the stack wrote (it says so, or a later release's step knows it by its content) is recorded in stack.files.json, so `stack sync` takes it over; any other is the app's code where `stack sync` refuses to write, and is a line to do by hand.
import { AUTH, DB, STACK } from "../modules.ts";
import { FILES_RECORD, NEXT_CONFIG, PROXY } from "../paths.ts";
import { hasConflictMarkers } from "../syntax.ts";

/** Owned paths, by the package that owns each, with how to tell a file there is the one the stack wrote: `recognise`, or else the stack's mark. */
export type OwnedPaths = readonly [
  pkg: string,
  paths: readonly string[],
  recognise?: (text: string) => boolean,
][];

/** 0.11's own paths, by the package that owns each: a later release's step lists the paths it adds. */
const OWNED: OwnedPaths = [
  [STACK, ["src/app/api/health/route.ts", NEXT_CONFIG, ".claude/rules/stack-ui.md"]],
  [DB, [".claude/rules/stack-database.md"]],
  [AUTH, [PROXY, "src/app/api/auth/[...all]/route.ts", "src/app/(auth)/actions.ts"]],
];

/** The stack's mark in a file it wrote, in its first three lines: `// Owned by @wwchen/stack…` in code, `(owned by @wwchen/stack…)` in a rule's front matter. */
const MARK = /owned by @wwchen\/stack/i;
const isMarked = (text: string) => MARK.test(text.split("\n").slice(0, 3).join("\n"));

export type OwnedFiles = {
  /** stack.files.json's text with the files it records, when that adds any. */
  record?: string;
  /** The paths this run records, sorted. */
  recorded: string[];
  /** Every path the record names once the run is done: `stack sync` writes them, so no edit touches them. */
  owned: Set<string>;
  todos: string[];
};

/** stack.files.json, read: path to owner, or a line saying why it cannot be. */
function readRecord(text: string | undefined): Record<string, string> | string {
  if (text === undefined) return {};
  if (hasConflictMarkers(text))
    return `${FILES_RECORD}: resolve the merge conflict, then run the upgrade again`;
  const unreadable = `${FILES_RECORD} is not a record the upgrade can read (\`{ "files": { "<path>": "<package>" } }\`); fix it, then run the upgrade again`;
  try {
    const files = (JSON.parse(text) as { files?: unknown } | null)?.files;
    if (typeof files !== "object" || files === null || Array.isArray(files)) return unreadable;
    const entries = Object.entries(files);
    if (entries.some(([, owner]) => typeof owner !== "string")) return unreadable;
    return Object.fromEntries(entries) as Record<string, string>;
  } catch {
    return unreadable;
  }
}

/**
 * The owned paths of the packages the app lists (`@wwchen/stack` always; `lists` says which others), 0.11's and then `later`'s, against the app's files and its record. A file there that the stack wrote (its path's `recognise` accepts it, or it is marked as the stack's) is recorded to its package, merged into the record's entries, sorted; one that is not is a line to do by hand. A path the record already names is left to `stack sync`.
 */
export function ownedFiles(
  read: (path: string) => string | undefined,
  lists: (pkg: string) => boolean,
  later: OwnedPaths = [],
): OwnedFiles {
  const record = readRecord(read(FILES_RECORD));
  if (typeof record === "string") return { recorded: [], owned: new Set(), todos: [record] };
  const added: Record<string, string> = {};
  const todos: string[] = [];
  for (const [pkg, paths, recognise = isMarked] of [...OWNED, ...later]) {
    if (pkg !== STACK && !lists(pkg)) continue;
    for (const path of paths) {
      const text = read(path);
      if (path in record || text === undefined) continue;
      if (recognise(text)) added[path] = pkg;
      else
        todos.push(
          `${path}:1: stack sync writes this file: move your code out of it or delete it, then run stack sync`,
        );
    }
  }
  const all = { ...record, ...added };
  const recorded = Object.keys(added).sort();
  const owned = new Set(Object.keys(all));
  if (recorded.length === 0) return { recorded, owned, todos };
  const files = Object.fromEntries(Object.entries(all).sort(([a], [b]) => (a < b ? -1 : 1)));
  return { record: `${JSON.stringify({ files }, null, 2)}\n`, recorded, owned, todos };
}
