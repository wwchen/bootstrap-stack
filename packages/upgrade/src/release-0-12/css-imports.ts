// The stack's stylesheets onto `@wwchen/stack-fe` in a CSS file's `@import` rules. A comment that names an old path is never changed; an old path anywhere else the edit does not reach is pointed out.
import { FE, STACK } from "../modules.ts";
import { applyEdits, type Edit, lineOf } from "../syntax.ts";
import { isOldPath, MOVED_CSS } from "./fe-imports.ts";

/** An `@import` whose first token is a quoted string or a `url()` of one: the quote, then the specifier. */
const IMPORT = /@import\s*(?:url\(\s*)?(["'])(.*?)\1/gi;
/** A run of characters a module specifier can hold: what separates CSS's tokens ends it. */
const TOKEN = /[^\s"'(),;{}]+/g;

/** The text with every CSS comment blanked to spaces of its length, its newlines kept, so a position in it is one in the text. An unclosed comment runs to the end. */
const withoutComments = (text: string) =>
  text.replace(/\/\*[\s\S]*?(?:\*\/|$)/g, (comment) => comment.replace(/[^\n]/g, " "));

/** What to write in place of an old path: fe's path for one of the stack's stylesheets, otherwise one of them. */
const fix = (specifier: string) => {
  const to = MOVED_CSS.get(specifier);
  return to === undefined
    ? `import the stack's CSS from "${FE}/globals.css" or "${FE}/app.css"`
    : `change it to "${to}"`;
};

/** A stylesheet with each `@import` of 0.11's stack CSS pointed at fe's, in the quote it is written with, and a line to do by hand, in line order, for any other stack UI path it names outside a comment. */
export function cssImportsEdit(path: string, text: string): { text: string; todos: string[] } {
  if (!text.includes(`${STACK}/`)) return { text, todos: [] };
  const code = withoutComments(text);
  const edits: Edit[] = [];
  const todos: { pos: number; say: string }[] = [];
  /** Where each old path an `@import` names starts, so the backstop below passes over it. */
  const imported = new Set<number>();
  for (const match of code.matchAll(IMPORT)) {
    const specifier = match[2] as string;
    if (!isOldPath(specifier)) continue;
    const start = match.index + match[0].length - 1 - specifier.length;
    imported.add(start);
    const to = MOVED_CSS.get(specifier);
    if (to) edits.push({ start, end: start + specifier.length, text: to });
    else {
      todos.push({
        pos: start,
        say: `"${specifier}" is not a path ${STACK} or ${FE} exports; ${fix(specifier)}`,
      });
    }
  }
  // The backstop: any other old path (an unquoted `url()`, a path outside an `@import`) is left as it is, and said on every run while it is there.
  for (const match of code.matchAll(TOKEN)) {
    if (imported.has(match.index) || !isOldPath(match[0])) continue;
    todos.push({
      pos: match.index,
      say: `"${match[0]}" is a path ${STACK} does not export, written where the upgrade does not move it (it moves an @import of a quoted path or a url() of one); ${fix(match[0])}`,
    });
  }
  return {
    text: applyEdits(text, edits),
    todos: todos
      .sort((a, b) => a.pos - b.pos)
      .map(({ pos, say }) => `${path}:${lineOf(text, pos)}: ${say}`),
  };
}
