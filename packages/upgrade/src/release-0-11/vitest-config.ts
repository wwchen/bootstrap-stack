// `vitest.config.ts` passes the generated fragments to the stack's preset, which puts each package's test values in `test.env`: `stackVitestConfig({ … }, { fragments })`, with `fragments` from `./src/stack/env.ts`. 0.10's `authTestEnv` goes wherever the app uses it (auth's test secret is among auth's test values), and so does a `setupFiles` entry naming 0.10's isolate module, which this release does not have. Each is its own edit, run in turn on the text the one before left.
import type * as TS from "typescript";
import { AUTH_ENV, STACK } from "../modules.ts";
import {
  type TemplateComment,
  templateCommentEdits,
  VITEST_COMMENT,
} from "../release-0-10/comments.ts";
import {
  bindingsOf,
  calls,
  type Edit,
  type FileChange,
  findProperty,
  importsOf,
  NO_CHANGE,
  propertyName,
  propertyValue,
  rewriteElements,
  type Todo,
  type Ts,
} from "../syntax.ts";
import { ISOLATE } from "./db-imports.ts";
import { generatedFrom, namesGenerated } from "./env.ts";

const PRESET = `${STACK}/configs/vitest`;
const SECRET = "authTestEnv";
const GENERATED = "fragments";
const NO_VALUES = `the app's tests get no package's test values, the database's closed-port DATABASE_URL among them, until it passes them: stackVitestConfig(…, { ${GENERATED} }), with \`${GENERATED}\` imported from "${generatedFrom("vitest.config.ts")}"`;

/** `vitest.config.ts`'s comment on its `stackVitestConfig` call, as the 0.9 and 0.10 templates wrote it and as this release's does. */
export const VITEST_COMMENT_0_11: TemplateComment = {
  earlier: [...VITEST_COMMENT.earlier, VITEST_COMMENT.template],
  template:
    "// The stack's preset (tests/unit and tests/integration, an isolated database, the `@/` alias) plus each package's test values from the generated fragments, and this app's own settings: `include`, `exclude`, `setupFiles` and `env` are added to the preset's.",
  stale: /\bauthTestEnv\b|\btest-only secrets?\b/i,
  why: "the preset takes each package's test values from the generated fragments, auth's test secret among them; there is no `authTestEnv`",
};

/** The local name the file binds the generated `fragments` to, when it imports them. */
function generatedLocal(ts: Ts, sf: TS.SourceFile, path: string): string | undefined {
  const locals = bindingsOf(ts, sf, generatedFrom(path), GENERATED).locals;
  return [...locals][0];
}

/** The preset's call gets `{ fragments }` as its second argument, and the file their import. */
export function vitestFragmentsEdit(ts: Ts, sf: TS.SourceFile, path: string): FileChange {
  const local = generatedLocal(ts, sf, path);
  const bindings = bindingsOf(ts, sf, PRESET, "stackVitestConfig");
  const found: TS.CallExpression[] = [];
  const visit = (node: TS.Node): void => {
    if (ts.isCallExpression(node) && calls(ts, node, "stackVitestConfig", bindings))
      found.push(node);
    ts.forEachChild(node, visit);
  };
  visit(sf);
  const todo = (node: TS.Node, what: string): FileChange => ({
    edits: [],
    todos: [{ pos: node.getStart(sf), say: (line) => `${path}:${line}: ${what}; ${NO_VALUES}` }],
  });
  const [call] = found;
  if (!call) {
    // A config that imports the fragments passes them its own way.
    if (local !== undefined) return NO_CHANGE;
    return todo(sf.statements[0] ?? sf, `it does not call stackVitestConfig from "${PRESET}"`);
  }
  if (found.length > 1) return todo(call, "stackVitestConfig is called more than once");

  const value = local === undefined || local === GENERATED ? GENERATED : `${GENERATED}: ${local}`;
  const edits: Edit[] = [];
  const [first, second] = call.arguments;
  if (!second) {
    const at = first ? first.end : call.end - 1;
    edits.push({ start: at, end: at, text: `${first ? ", " : "{}, "}{ ${value} }` });
    // The call takes a second argument, so Biome lays it out afresh: the options on one line, which it breaks where they do not fit.
    const flat = first && oneLine(ts, sf, first);
    if (first && flat !== undefined && flat !== first.getText(sf)) {
      edits.push({ start: first.getStart(sf), end: first.end, text: flat });
    }
  } else if (!ts.isObjectLiteralExpression(second)) {
    return todo(second, "stackVitestConfig's second argument is not an object literal");
  } else if (findProperty(ts, second, GENERATED)) {
    return NO_CHANGE;
  } else {
    const appended = rewriteElements(ts, sf, second, { append: [value] });
    if (!appended) return todo(second, "the upgrade cannot lay out stackVitestConfig's options");
    edits.push(...appended);
  }
  if (local === undefined) {
    const clash = namesGenerated(ts, sf);
    if (clash) return todo(clash, `the file already names ${GENERATED}`);
    // Beside the preset's import, which stays: it binds the call.
    const preset = importsOf(ts, sf, PRESET)[0] as TS.ImportDeclaration;
    const quote = sf.text[preset.moduleSpecifier.getStart(sf)] as string;
    edits.push({
      start: preset.end,
      end: preset.end,
      text: `\nimport { ${GENERATED} } from ${quote}${generatedFrom(path)}${quote};`,
    });
  }
  // The template's comment on the call says what the preset gives; this release's says the fragments give the test values.
  const comment = templateCommentEdits(ts, sf, path, [call], VITEST_COMMENT_0_11);
  return { edits: [...edits, ...comment.edits], todos: comment.todos };
}

/** 0.10's `authTestEnv`, which this release does not export: `env: authTestEnv` and `...authTestEnv` go, and its import with them; any other use is a line to do by hand, and the file is left. */
export function authTestEnvEdit(ts: Ts, sf: TS.SourceFile, path: string): FileChange {
  if (!sf.text.includes(SECRET)) return NO_CHANGE;
  const locals = bindingsOf(ts, sf, AUTH_ENV, SECRET).locals;
  if (locals.size === 0) return NO_CHANGE;
  /** Per object literal, the elements that go. */
  const dropped = new Map<TS.ObjectLiteralExpression, Set<TS.Node>>();
  const drop = (container: TS.ObjectLiteralExpression, element: TS.Node) =>
    dropped.set(container, new Set([...(dropped.get(container) ?? []), element]));
  const todos: Todo[] = [];
  const visit = (node: TS.Node): void => {
    if (ts.isImportDeclaration(node)) return;
    if (ts.isIdentifier(node) && locals.has(node.text)) {
      const parent = node.parent;
      if (ts.isSpreadAssignment(parent) && ts.isObjectLiteralExpression(parent.parent)) {
        const object = parent.parent;
        const rest = object.properties.filter((p) => p !== parent);
        // `env: { ...authTestEnv }` goes whole.
        const holder = object.parent;
        if (
          rest.length === 0 &&
          ts.isPropertyAssignment(holder) &&
          propertyName(ts, holder) === "env" &&
          ts.isObjectLiteralExpression(holder.parent)
        ) {
          drop(holder.parent, holder);
        } else drop(object, parent);
      } else if (
        ts.isPropertyAssignment(parent) &&
        parent.initializer === node &&
        propertyName(ts, parent) === "env" &&
        ts.isObjectLiteralExpression(parent.parent)
      ) {
        drop(parent.parent, parent);
      } else {
        todos.push({
          pos: node.getStart(sf),
          say: (line) =>
            `${path}:${line}: ${SECRET} is not exported in this release, and auth's test secret is among the test values stackVitestConfig takes from the generated fragments; remove this use of it`,
        });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  if (todos.length > 0) return { edits: [], todos };
  const edits: Edit[] = [];
  for (const [container, elements] of dropped) {
    const rewritten = rewriteElements(ts, sf, container, {
      map: (el) => (elements.has(el) ? null : el.getText(sf)),
    });
    if (!rewritten) {
      return {
        edits: [],
        todos: [
          {
            pos: container.getStart(sf),
            say: (line) =>
              `${path}:${line}: the upgrade cannot lay out this object; remove ${SECRET} from it by hand: it is not exported in this release`,
          },
        ],
      };
    }
    edits.push(...rewritten);
  }
  return { edits: [...edits, ...importEdits(ts, sf, AUTH_ENV, locals)], todos: [] };
}

/** A `setupFiles` entry naming 0.10's isolate module goes, and `setupFiles` with it when nothing else is in it. */
export function isolateSetupEdit(ts: Ts, sf: TS.SourceFile, path: string): FileChange {
  if (!sf.text.includes(ISOLATE)) return NO_CHANGE;
  const edits: Edit[] = [];
  const todos: Todo[] = [];
  const visit = (node: TS.Node): void => {
    if (
      ts.isPropertyAssignment(node) &&
      propertyName(ts, node) === "setupFiles" &&
      ts.isObjectLiteralExpression(node.parent)
    ) {
      const value = propertyValue(ts, node);
      const isIsolate = (el: TS.Node) => ts.isStringLiteralLike(el) && el.text === ISOLATE;
      const entries = value && ts.isArrayLiteralExpression(value) ? value.elements : undefined;
      const whole =
        (value && isIsolate(value)) || (entries && entries.length > 0 && entries.every(isIsolate));
      const done = whole
        ? rewriteElements(ts, sf, node.parent, {
            map: (el) => (el === node ? null : el.getText(sf)),
          })
        : entries?.some(isIsolate)
          ? rewriteElements(ts, sf, value as TS.ArrayLiteralExpression, {
              map: (el) => (isIsolate(el) ? null : el.getText(sf)),
            })
          : [];
      if (done) edits.push(...done);
      else
        todos.push({
          pos: node.getStart(sf),
          say: (line) =>
            `${path}:${line}: remove "${ISOLATE}" from setupFiles by hand: this release does not have it`,
        });
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return todos.length > 0 ? { edits: [], todos } : { edits, todos };
}

/** An expression's text on one line, without trailing commas, or undefined when it holds a comment or JSX, whose line breaks matter. Each line break between two tokens is a space; nothing inside a token (a template literal's text) changes. */
function oneLine(ts: Ts, sf: TS.SourceFile, node: TS.Node): string | undefined {
  const tokens: TS.Node[] = [];
  let kept = true;
  const visit = (n: TS.Node): void => {
    const jsDoc = n.kind >= ts.SyntaxKind.FirstJSDocNode && n.kind <= ts.SyntaxKind.LastJSDocNode;
    if (jsDoc || ts.isJsxElement(n) || ts.isJsxSelfClosingElement(n) || ts.isJsxFragment(n)) {
      kept = false;
      return;
    }
    const children = n.getChildren(sf);
    if (children.length > 0) for (const child of children) visit(child);
    else if (n.getStart(sf) < n.end) tokens.push(n);
  };
  visit(node);
  if (!kept) return undefined;
  const closes = [ts.SyntaxKind.CloseBraceToken, ts.SyntaxKind.CloseBracketToken];
  let text = "";
  let end: number | undefined;
  for (const [i, token] of tokens.entries()) {
    const start = token.getStart(sf);
    const between = end === undefined ? "" : sf.text.slice(end, start);
    // A comment between tokens.
    if (between.trim() !== "") return undefined;
    end = token.end;
    const next = tokens[i + 1];
    if (token.kind === ts.SyntaxKind.CommaToken && next && closes.includes(next.kind)) continue;
    text += (between.includes("\n") ? " " : between) + sf.text.slice(start, token.end);
  }
  return text;
}

/** `module`'s imports without the bindings named `locals`: their names dropped, or the whole declaration when it binds nothing else. */
function importEdits(ts: Ts, sf: TS.SourceFile, module: string, locals: Set<string>): Edit[] {
  const edits: Edit[] = [];
  for (const decl of importsOf(ts, sf, module)) {
    const clause = decl.importClause;
    const bindings = clause?.namedBindings;
    if (!clause || !bindings || !ts.isNamedImports(bindings)) continue;
    const kept = bindings.elements.filter((el) => !locals.has(el.name.text));
    if (kept.length === bindings.elements.length) continue;
    if (kept.length > 0) {
      const names = kept.map((el) => el.getText(sf)).join(", ");
      edits.push({ start: bindings.getStart(sf), end: bindings.end, text: `{ ${names} }` });
    } else if (clause.name) {
      edits.push({ start: clause.name.end, end: bindings.end, text: "" });
    } else {
      const end = sf.text[decl.end] === "\n" ? decl.end + 1 : decl.end;
      edits.push({ start: decl.getStart(sf), end, text: "" });
    }
  }
  return edits;
}
