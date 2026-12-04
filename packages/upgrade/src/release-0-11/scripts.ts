// `stack sync-blocks` is `stack sync` in this release, which writes the files packages own and the generated modules as well as the blocks. package.json's scripts are rewritten; a string in the app's code that is exactly `sync-blocks` is pointed out on every run while it is there, since no such command runs.
import type * as TS from "typescript";
import type { FileChange, Todo, Ts } from "../syntax.ts";

const OLD = "sync-blocks";
/** `stack sync-blocks`, however it is run (`stack`, `pnpm exec stack`), and not a longer command that starts with it. */
const COMMAND = /\bstack sync-blocks(?![\w-])/;

/** package.json with each script's `stack sync-blocks` as `stack sync`, and the names of the scripts it rewrote. Nothing else in the file moves. */
export function scriptsEdit(pkgText: string): { text: string; rewritten: string[] } {
  const pkg = JSON.parse(pkgText) as { scripts?: Record<string, unknown> };
  const scripts = pkg.scripts ?? {};
  const rewritten = Object.keys(scripts).filter(
    (name) => typeof scripts[name] === "string" && COMMAND.test(scripts[name] as string),
  );
  if (rewritten.length === 0) return { text: pkgText, rewritten };
  for (const name of rewritten) {
    scripts[name] = (scripts[name] as string).replace(
      new RegExp(COMMAND.source, "g"),
      "stack sync",
    );
  }
  return { text: `${JSON.stringify(pkg, null, 2)}\n`, rewritten };
}

/** Each string in a file that is exactly `sync-blocks`, the command's name as code passes it to the CLI (`spawn(…, [stackBin, "sync-blocks"])`). */
export function syncBlocksStrings(ts: Ts, sf: TS.SourceFile, path: string): FileChange {
  if (!sf.text.includes(OLD)) return { edits: [], todos: [] };
  const todos: Todo[] = [];
  const visit = (node: TS.Node): void => {
    if (ts.isStringLiteralLike(node) && node.text === OLD) {
      todos.push({
        pos: node.getStart(sf),
        say: (line) =>
          `${path}:${line}: a string names the command "${OLD}", which this release's \`stack\` does not have; if it runs the CLI, change it to "sync"`,
      });
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return { edits: [], todos };
}
