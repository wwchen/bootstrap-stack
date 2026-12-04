// The template's comments this release makes false. On a node it rewrites: on the template's own text it is replaced with the template's text of this release; on an app's own wording of it, it is a line to do by hand. In a file the stack's blocks go in: the template's own text is replaced, and the app's own wording is left.
import type * as TS from "typescript";
import { BLOCK_FILES, type BlockFile } from "../paths.ts";
import type { Edit, FileChange, Ts } from "../syntax.ts";

/** A comment earlier templates wrote, the text this release's template writes, and what makes an app's own wording of it false (`why`, said when `stale` matches). */
export type TemplateComment = {
  earlier: readonly string[];
  template: string;
  stale?: RegExp;
  why?: string;
};

/** `src/lib/env.ts`'s comment on the app's `defineEnv` call. */
export const ENV_COMMENT: TemplateComment = {
  earlier: [
    "/**\n * The stack's variables plus this app's. Add a variable to `schema` (and `.env.example`, outside the stack block); add it to `productionRequired` if production cannot run without it.\n */",
  ],
  template:
    "/**\n * Each package's variables (its fragment) plus this app's. Add a variable to `schema` (and `.env.example`, outside the stack's blocks); add it to `productionRequired` if production cannot run without it.\n */",
  stale: /\bthe stack block\b|\bthe stack's variables plus\b/i,
  why: "each package gives its own variables (a fragment) and its own `.env.example` block",
};

/** `vitest.config.ts`'s comment on its `stackVitestConfig` call. */
export const VITEST_COMMENT: TemplateComment = {
  earlier: [
    "// The stack's preset (tests/unit and tests/integration, an isolated database, the `@/` alias, test-only secrets) plus this app's own settings: `include`, `exclude`, `setupFiles` and `env` are added to the preset's.",
  ],
  template:
    "// The stack's preset (tests/unit and tests/integration, an isolated database, the `@/` alias) plus this app's own settings: `include`, `exclude`, `setupFiles` and `env` are added to the preset's. `authTestEnv` is auth's test-only secret.",
  stale: /\btest-only secrets?\b/i,
  why: "the preset supplies no secret; `authTestEnv` is auth's test-only secret",
};

/** A comment the 0.9 template wrote above or below the stack's block in a file the blocks go in, and the template's text of it now, which says there is a block per composed package. */
export type BlockFileComment = { file: BlockFile; template09: string; template: string };

export const BLOCK_FILE_COMMENTS: readonly BlockFileComment[] = [
  {
    file: BLOCK_FILES.agents,
    template09: "<!-- What this app is and its own rules go here, outside the stack block. -->",
    template: "<!-- What this app is and its own rules go here, outside the stack's blocks. -->",
  },
  {
    file: BLOCK_FILES.claude,
    template09:
      "<!-- What this app is and its own rules go here, outside the stack block. AGENTS.md has the same\n     stack rules for other agents. -->",
    template:
      "<!-- What this app is and its own rules go here, outside the stack's blocks. AGENTS.md has the same stack rules for other agents. -->",
  },
  {
    file: BLOCK_FILES.gitignore,
    template09:
      "# This app's own ignores go above the stack block; the block keeps `!.env.example` last.",
    template:
      "# This app's own ignores go above the stack's blocks, so the `stack` block's `!.env.example` comes after them.",
  },
  {
    file: BLOCK_FILES.envExample,
    template09:
      "# This app's own variables go here, below the stack block. Names only, never a value.",
    template:
      "# This app's own variables go here, below the stack's blocks. Names only, never a value.",
  },
];

/**
 * `text` with `comment.template09`, found once and as whole lines, replaced by `comment.template`, in the file's own line breaks. Anything else, the app's own wording included, is left as it is.
 */
export function blockFileCommentEdit(text: string, comment: BlockFileComment): string {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const inFile = (lines: string) => lines.split("\n").join(eol);
  const from = inFile(comment.template09);
  const at = text.indexOf(from);
  if (at === -1 || text.indexOf(from, at + 1) !== -1) return text;
  const end = at + from.length;
  const wholeLines =
    (at === 0 || text[at - 1] === "\n") && (end === text.length || text.startsWith(eol, end));
  return wholeLines ? `${text.slice(0, at)}${inFile(comment.template)}${text.slice(end)}` : text;
}

/** A comment's words, without its markers, its line breaks or its indentation. */
const words = (comment: string) =>
  comment
    .replace(/^\/\*\*?|\*\/$/g, "")
    .replace(/^\s*(?:\/\/|\*)/gm, "")
    .replace(/\s+/g, " ")
    .trim();

/**
 * The comments before each top-level statement that holds one of `nodes`, once per statement however many of `nodes` it holds: one that is one of `comment.earlier` (however it is wrapped or indented) becomes `comment.template`; one in the app's own words that `comment.stale` matches, read as one line, is a line to do by hand.
 */
export function templateCommentEdits(
  ts: Ts,
  sf: TS.SourceFile,
  path: string,
  nodes: readonly TS.Node[],
  comment: TemplateComment,
): FileChange {
  const statements = new Set<TS.Node>();
  for (const node of nodes) {
    let statement = node;
    while (statement.parent && !ts.isSourceFile(statement.parent)) statement = statement.parent;
    statements.add(statement);
  }
  const edits: Edit[] = [];
  const todos: FileChange["todos"] = [];
  for (const statement of statements) {
    for (const range of ts.getLeadingCommentRanges(sf.text, statement.getFullStart()) ?? []) {
      const text = sf.text.slice(range.pos, range.end);
      if (comment.earlier.some((earlier) => words(text) === words(earlier))) {
        edits.push({ start: range.pos, end: range.end, text: comment.template });
      } else if (comment.stale?.test(words(text))) {
        todos.push({
          pos: range.pos,
          say: (line) => `${path}:${line}: reword this comment: ${comment.why}`,
        });
      }
    }
  }
  return { edits, todos };
}
