// The stack's stylesheets onto `@wwchen/stack-fe` in a CSS file's `@import` rules. A comment that names an old path is never changed.
import { FE, STACK } from "../modules.ts";
import { applyEdits, type Edit, lineOf } from "../syntax.ts";
import { isOldUiPath, MOVED_CSS } from "./fe-imports.ts";

/** An `@import` whose first token is a quoted string or a `url()` of one: the quote, then the specifier. */
const IMPORT = /@import\s*(?:url\(\s*)?(["'])(.*?)\1/gi;

/** The text with every CSS comment blanked to spaces of its length, its newlines kept, so a position in it is one in the text. An unclosed comment runs to the end. */
const withoutComments = (text: string) =>
  text.replace(/\/\*[\s\S]*?(?:\*\/|$)/g, (comment) => comment.replace(/[^\n]/g, " "));

/** A stylesheet with each `@import` of 0.11's stack CSS pointed at fe's, in the quote it is written with, and a line to do by hand for any other stack UI path it imports. */
export function cssImportsEdit(path: string, text: string): { text: string; todos: string[] } {
  if (!text.includes(`${STACK}/ui`)) return { text, todos: [] };
  const edits: Edit[] = [];
  const todos: string[] = [];
  for (const match of withoutComments(text).matchAll(IMPORT)) {
    const specifier = match[2] as string;
    if (!isOldUiPath(specifier)) continue;
    const start = match.index + match[0].length - 1 - specifier.length;
    const to = MOVED_CSS.get(specifier);
    if (to) {
      edits.push({ start, end: start + specifier.length, text: to });
      continue;
    }
    todos.push(
      `${path}:${lineOf(text, start)}: "${specifier}" is not a path ${STACK} or ${FE} exports; import the stack's CSS from "${FE}/globals.css" or "${FE}/app.css"`,
    );
  }
  return { text: applyEdits(text, edits), todos };
}
