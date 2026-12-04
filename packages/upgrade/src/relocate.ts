// Finding a position again once Biome has formatted the file: a line to do by hand is counted in the file as written, never in the text before formatting.
//
// Both texts are read as tokens Biome's formatter keeps: commas, semicolons and parentheses (which it adds and drops) are left out, a string is its value whatever its quotes, JSX text is its words, a `{" "}` it adds is left out, and so is the leading `|` or `&` it puts before a broken union. Biome's import organizer sorts declarations and the names in their braces, so each top-level statement is matched by its tokens with those names sorted, never by where it sits.
import type * as TS from "typescript";
import type { Ts } from "./syntax.ts";

type Token = { text: string; start: number };

/** A top-level statement, its tokens, and its key: those tokens' texts, which another text of the file matches. A statement with no tokens (`;`) is left out. */
type Statement = { node: TS.Statement; key: string; tokens: Token[] };

/** The tokens of a node, in the order they are written, with the names in an import or export's braces sorted. */
function tokensOf(ts: Ts, sf: TS.SourceFile, node: TS.Node): Token[] {
  const K = ts.SyntaxKind;
  const dropped = new Set([
    K.CommaToken,
    K.SemicolonToken,
    K.OpenParenToken,
    K.CloseParenToken,
    K.EndOfFileToken,
  ]);
  const out: Token[] = [];
  const visit = (n: TS.Node): void => {
    if (n.kind >= K.FirstJSDocNode && n.kind <= K.LastJSDocNode) return;
    if (ts.isJsxText(n)) {
      for (const word of n.text.matchAll(/\S+/g)) {
        out.push({ text: word[0], start: n.pos + word.index });
      }
      return;
    }
    if (
      ts.isJsxExpression(n) &&
      n.expression &&
      ts.isStringLiteral(n.expression) &&
      n.expression.text.trim() === ""
    ) {
      return;
    }
    if (ts.isStringLiteralLike(n) || ts.isNumericLiteral(n) || ts.isBigIntLiteral(n)) {
      out.push({ text: n.text, start: n.getStart(sf) });
      return;
    }
    const children = n.getChildren(sf);
    if (children.length === 0) {
      if (!dropped.has(n.kind)) out.push({ text: n.getText(sf), start: n.getStart(sf) });
      return;
    }
    if (ts.isNamedImports(n) || ts.isNamedExports(n)) {
      const names = (n.elements as readonly TS.Node[])
        .map((el) => tokensOf(ts, sf, el))
        .sort((a, b) => compare(textOf(a), textOf(b)));
      const [open] = children;
      const close = children.at(-1) as TS.Node;
      if (open) visit(open);
      for (const name of names) out.push(...name);
      visit(close);
      return;
    }
    const at = out.length;
    for (const child of children) visit(child);
    const operator = ts.isUnionTypeNode(n) ? "|" : ts.isIntersectionTypeNode(n) ? "&" : undefined;
    if (operator && out[at]?.text === operator) out.splice(at, 1);
  };
  visit(node);
  return out;
}

const textOf = (tokens: Token[]) => tokens.map((t) => t.text).join("\u0000");
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

const cache = new WeakMap<TS.SourceFile, Statement[]>();

function statementsOf(ts: Ts, sf: TS.SourceFile): Statement[] {
  let statements = cache.get(sf);
  if (!statements) {
    statements = sf.statements
      .map((node) => ({ node, tokens: tokensOf(ts, sf, node) }))
      .filter(({ tokens }) => tokens.length > 0)
      .map(({ node, tokens }) => ({ node, key: textOf(tokens), tokens }));
    cache.set(sf, statements);
  }
  return statements;
}

/** How many tokens on either side of a position the fallback matches: enough to be unique in a file, few enough to stay clear of a reordered import above it. */
const REACH = 4;

/**
 * Where `pos` in `before` sits in `after`, the same file formatted; undefined when it cannot be found for certain. A position in a statement's leading comments goes with that statement, as Biome moves a comment with the statement under it: it is found in the comment at the same place among the statement's comments in `after` (when both have as many), or else at the statement's first token. Any other position is the token at or after it. Its statement is found by its tokens, among those with the same tokens by its order (only when both texts have as many of them); failing that, by the tokens around it, when they occur once in `after`.
 */
export function relocate(
  ts: Ts,
  before: TS.SourceFile,
  after: TS.SourceFile,
  pos: number,
): number | undefined {
  const was = statementsOf(ts, before);
  const is = statementsOf(ts, after);
  // The statement `pos` is in, its leading comments included: the last that starts at or before it, or the first.
  const at = Math.max(
    0,
    was.findLastIndex((s) => s.node.getFullStart() <= pos),
  );
  const statement = was[at];
  if (!statement) return undefined;
  const token = tokenIn(was, is, at, pos);
  if (token === undefined || pos >= (statement.tokens[0] as Token).start) return token;
  const moved = is.find((s) => s.tokens[0]?.start === token);
  return (moved && inComment(ts, before, statement.node, after, moved.node, pos)) ?? token;
}

/** Where `pos`, in a comment before `from`, sits in `after`: in the comment at the same place before `to` when both statements have as many comments, else in the one comment of `after` with its text; at the same offset when the comment's text is unchanged. */
function inComment(
  ts: Ts,
  before: TS.SourceFile,
  from: TS.Node,
  after: TS.SourceFile,
  to: TS.Node,
  pos: number,
): number | undefined {
  const was = ts.getLeadingCommentRanges(before.text, from.getFullStart()) ?? [];
  const is = ts.getLeadingCommentRanges(after.text, to.getFullStart()) ?? [];
  const old = was.find((c) => c.pos <= pos && pos < c.end);
  if (!old) return undefined;
  const text = before.text.slice(old.pos, old.end);
  const now = was.length === is.length ? is[was.indexOf(old)] : undefined;
  if (now) return after.text.slice(now.pos, now.end) === text ? now.pos + (pos - old.pos) : now.pos;
  const at = after.text.indexOf(text);
  return at !== -1 && after.text.indexOf(text, at + 1) === -1 ? at + (pos - old.pos) : undefined;
}

/** Where the token at or after `pos`, in statement `at` of `was`, sits among `is`. */
function tokenIn(was: Statement[], is: Statement[], at: number, pos: number): number | undefined {
  const statement = was[at] as Statement;
  const first = statement.tokens.findIndex((t) => t.start >= pos);
  const index = first === -1 ? statement.tokens.length - 1 : first;

  const alike = (list: Statement[]) => list.filter((s) => s.key === statement.key);
  const same = alike(was);
  const now = alike(is);
  if (same.length === now.length) return now[same.indexOf(statement)]?.tokens[index]?.start;

  const flat = (list: Statement[]) => list.flatMap((s) => s.tokens);
  const all = flat(was);
  const target = flat(was.slice(0, at)).length + index;
  const from = Math.max(0, target - REACH);
  const window = all.slice(from, target + REACH + 1).map((t) => t.text);
  const offset = target - from;
  const found = flat(is);
  const matches: number[] = [];
  for (let i = 0; i + window.length <= found.length; i++) {
    if (window.every((text, j) => found[i + j]?.text === text)) matches.push(i + offset);
  }
  return matches.length === 1 ? found[matches[0] as number]?.start : undefined;
}
