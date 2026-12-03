// `vitest.config.ts` passes auth's test-only secret: `stackVitestConfig({ test: { env: { ...authTestEnv, …existing } } })`, with `authTestEnv` imported from `@wwchen/stack-auth/env`.
import type * as TS from "typescript";
import { AUTH_ENV, STACK } from "../modules.ts";
import {
  bindingsOf,
  calls,
  type Edit,
  type FileChange,
  findProperty,
  hasIdentifier,
  importsOf,
  NO_CHANGE,
  propertyValue,
  rewriteElements,
  type Ts,
} from "../syntax.ts";
import { templateCommentEdits, VITEST_COMMENT } from "./comments.ts";

export const VITEST_CONFIG = "vitest.config.ts";
const PRESET = `${STACK}/configs/vitest`;
const SECRET = "authTestEnv";
const BY_HAND = `add ...${SECRET} (from "${AUTH_ENV}") to stackVitestConfig's test.env`;

export function vitestConfigEdit(ts: Ts, sf: TS.SourceFile, path: string): FileChange {
  if (hasIdentifier(ts, sf, new Set([SECRET]))) return NO_CHANGE;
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
    todos: [{ pos: node.getStart(sf), say: (line) => `${path}:${line}: ${what}; ${BY_HAND}` }],
  });
  const [call] = found;
  // A config built without the stack's preset still needs the secret, or auth's tests fail to start.
  if (!call)
    return todo(sf.statements[0] ?? sf, `it does not call stackVitestConfig from "${PRESET}"`);
  if (found.length > 1) return todo(call, "stackVitestConfig is called more than once");

  const edits = envEdits(ts, sf, call);
  if (typeof edits === "string") return todo(call, edits);
  const preset = importsOf(ts, sf, PRESET)[0] as TS.ImportDeclaration;
  const quote = sf.text[(preset.moduleSpecifier as TS.StringLiteral).getStart(sf)] as string;
  edits.push({
    start: preset.end,
    end: preset.end,
    text: `\nimport { ${SECRET} } from ${quote}${AUTH_ENV}${quote};`,
  });
  // The template's comment on the call says the preset gives test-only secrets; the secret is auth's.
  const comment = templateCommentEdits(ts, sf, path, [call], VITEST_COMMENT);
  return { edits: [...edits, ...comment.edits], todos: comment.todos };
}

/** The edits that put the secret first in the preset's `test.env`, or why the call is left for a person. */
function envEdits(ts: Ts, sf: TS.SourceFile, call: TS.CallExpression): Edit[] | string {
  const options = call.arguments[0];
  if (!options) {
    const at = call.end - 1;
    return [{ start: at, end: at, text: `{ test: { env: ${SECRET} } }` }];
  }
  if (!ts.isObjectLiteralExpression(options))
    return "stackVitestConfig's options are not an object literal";
  const test = findProperty(ts, options, "test");
  if (!test) {
    return (
      rewriteElements(ts, sf, options, { append: [`test: { env: ${SECRET} }`] }) ??
      "the upgrade cannot lay out stackVitestConfig's options"
    );
  }
  const testValue = propertyValue(ts, test);
  if (!testValue || !ts.isObjectLiteralExpression(testValue))
    return "stackVitestConfig's test is not an object literal";
  const env = findProperty(ts, testValue, "env");
  if (!env) {
    return (
      rewriteElements(ts, sf, testValue, { append: [`env: ${SECRET}`] }) ??
      "the upgrade cannot lay out stackVitestConfig's test"
    );
  }
  const value = propertyValue(ts, env);
  if (!value) return "stackVitestConfig's test.env is not a plain property";
  if (ts.isObjectLiteralExpression(value)) {
    if (value.properties.length === 0)
      return [{ start: value.getStart(sf), end: value.end, text: SECRET }];
    return (
      rewriteElements(ts, sf, value, { prepend: [`...${SECRET}`] }) ??
      "the upgrade cannot lay out stackVitestConfig's test.env"
    );
  }
  return [
    {
      start: value.getStart(sf),
      end: value.end,
      text: `{ ...${SECRET}, ...${value.getText(sf)} }`,
    },
  ];
}
