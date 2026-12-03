// A template comment on a node this release rewrites, which the rewrite would leave false: on the template's own text it is replaced with the template's text of this release; on an app's own wording of it, it is a line to do by hand.
import type * as TS from "typescript";
import type { Edit, FileChange, Ts } from "../syntax.ts";

/** A comment the 0.9 template wrote, the template's text of it now, and what makes an app's own wording of it false. */
export type TemplateComment = { template09: string; template: string; stale: RegExp; why: string };

/** `src/lib/env.ts`'s comment on the app's `defineEnv` call. */
export const ENV_COMMENT: TemplateComment = {
  template09:
    "/**\n * The stack's variables plus this app's. Add a variable to `schema` (and `.env.example`, outside the stack block); add it to `productionRequired` if production cannot run without it.\n */",
  template:
    "/**\n * Each package's variables (its fragment) plus this app's. Add a variable to `schema` (and `.env.example`, outside the stack's blocks); add it to `productionRequired` if production cannot run without it.\n */",
  stale: /\bthe stack block\b|\bthe stack's variables plus\b/i,
  why: "each package gives its own variables (a fragment) and its own `.env.example` block",
};

/** `vitest.config.ts`'s comment on its `stackVitestConfig` call. */
export const VITEST_COMMENT: TemplateComment = {
  template09:
    "// The stack's preset (tests/unit and tests/integration, an isolated database, the `@/` alias, test-only secrets) plus this app's own settings: `include`, `exclude`, `setupFiles` and `env` are added to the preset's.",
  template:
    "// The stack's preset (tests/unit and tests/integration, an isolated database, the `@/` alias) plus this app's own settings: `include`, `exclude`, `setupFiles` and `env` are added to the preset's. `authTestEnv` is auth's test-only secret.",
  stale: /\btest-only secrets?\b/i,
  why: "the preset supplies no secret; `authTestEnv` is auth's test-only secret",
};

/** A comment's words, without its markers, its line breaks or its indentation. */
const words = (comment: string) =>
  comment
    .replace(/^\/\*\*?|\*\/$/g, "")
    .replace(/^\s*(?:\/\/|\*)/gm, "")
    .replace(/\s+/g, " ")
    .trim();

/**
 * The comments before each top-level statement that holds one of `nodes`, once per statement however many of `nodes` it holds: one that is `comment.template09` (however it is wrapped or indented) becomes `comment.template`; one in the app's own words that `comment.stale` matches is a line to do by hand.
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
      if (words(text) === words(comment.template09)) {
        edits.push({ start: range.pos, end: range.end, text: comment.template });
      } else if (comment.stale.test(text)) {
        todos.push({
          pos: range.pos,
          say: (line) => `${path}:${line}: reword this comment: ${comment.why}`,
        });
      }
    }
  }
  return { edits, todos };
}
