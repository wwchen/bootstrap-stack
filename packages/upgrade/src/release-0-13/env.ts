// The app's env stops listing `connectionsEnv` after the generated `fragments`, which carries it once the app lists `@wwchen/stack-connections`: `defineEnv({ fragments: [...fragments, connectionsEnv] })` becomes `defineEnv({ fragments })`, and a fragment of the app's own stays after `fragments`. Listed twice, `defineEnv` throws "TOKEN_ENCRYPTION_KEY is defined twice" when the app starts.
import type * as TS from "typescript";
import { CONNECTIONS, CONNECTIONS_PKG, ENV } from "../modules.ts";
import { GENERATED_ENV } from "../paths.ts";
import { type TemplateComment, templateCommentEdits } from "../release-0-10/comments.ts";
import { generatedFrom, unusedImportEdits } from "../release-0-11/env.ts";
import {
  bindingsOf,
  calls,
  type Edit,
  type FileChange,
  findProperty,
  NO_CHANGE,
  namesModule,
  propertyValue,
  rewriteElements,
  type Todo,
  type Ts,
} from "../syntax.ts";

const GENERATED = "fragments";
const NAME = "connectionsEnv";
/** The modules an app imports connections' fragment from: 0.12's path, or the package's. */
const FROM = [`${CONNECTIONS}/env`, `${CONNECTIONS_PKG}/env`];

/** The app's own comment on a `defineEnv` call it rewrites, when it names `connectionsEnv`: no template wrote one, so it is a line to do by hand. */
const COMMENT: TemplateComment = {
  earlier: [],
  template: "",
  stale: /\bconnectionsEnv\b/,
  why: "it names `connectionsEnv`, which the generated `fragments` carries once the app lists @wwchen/stack-connections, so the env lists it nowhere else",
};

/** The rewrite of each `defineEnv` call whose `fragments` spreads the generated `fragments` and lists `connectionsEnv` again. `lists`: whether the app's package.json lists a package, once the upgrade has added what it needs. */
export function connectionsEnvEdit(lists: (pkg: string) => boolean) {
  return (ts: Ts, sf: TS.SourceFile, path: string): FileChange => {
    if (!lists(CONNECTIONS_PKG) || !sf.text.includes("defineEnv") || !sf.text.includes(NAME)) {
      return NO_CHANGE;
    }
    const defineEnv = bindingsOf(ts, sf, ENV, "defineEnv");
    if (defineEnv.locals.size + defineEnv.namespaces.size === 0) return NO_CHANGE;

    // The local names the file binds connections' fragment to, and the generated `fragments`.
    const locals = new Set<string>();
    const namespaces = new Set<string>();
    for (const from of FROM) {
      const bound = bindingsOf(ts, sf, from, NAME);
      for (const name of bound.locals) locals.add(name);
      for (const name of bound.namespaces) namespaces.add(name);
    }
    if (locals.size + namespaces.size === 0) return NO_CHANGE;
    let generated: string | undefined;
    for (const decl of sf.statements.filter(ts.isImportDeclaration)) {
      const bindings = decl.importClause?.namedBindings;
      if (!bindings || !ts.isNamedImports(bindings) || !ts.isStringLiteral(decl.moduleSpecifier))
        continue;
      for (const el of bindings.elements) {
        if (
          (el.propertyName ?? el.name).text === GENERATED &&
          namesModule(path, decl.moduleSpecifier.text, GENERATED_ENV)
        )
          generated = el.name.text;
      }
    }

    const isConnectionsEnv = (el: TS.Node) =>
      (ts.isIdentifier(el) && locals.has(el.text)) ||
      (ts.isPropertyAccessExpression(el) &&
        ts.isIdentifier(el.expression) &&
        namespaces.has(el.expression.text) &&
        el.name.text === NAME);
    const spreadsGenerated = (el: TS.Node) =>
      generated !== undefined &&
      ts.isSpreadElement(el) &&
      ts.isIdentifier(el.expression) &&
      el.expression.text === generated;

    const found: TS.CallExpression[] = [];
    const visit = (node: TS.Node): void => {
      if (ts.isCallExpression(node) && calls(ts, node, "defineEnv", defineEnv)) found.push(node);
      ts.forEachChild(node, visit);
    };
    visit(sf);

    const edits: Edit[] = [];
    const todos: Todo[] = [];
    const removed: TS.Node[] = [];
    const rewritten: TS.CallExpression[] = [];
    for (const call of found) {
      const options = call.arguments[0];
      if (!options || !ts.isObjectLiteralExpression(options)) continue;
      const prop = findProperty(ts, options, GENERATED);
      if (!prop || ts.isShorthandPropertyAssignment(prop)) continue;
      const value = propertyValue(ts, prop);
      if (value && ts.isIdentifier(value) && value.text === generated) continue;
      if (value && ts.isArrayLiteralExpression(value)) {
        const elements = [...value.elements];
        // A list without a spread holds only what it names, so it cannot name a variable twice through `fragments`.
        if (!elements.some(ts.isSpreadElement)) continue;
        if (elements.some(spreadsGenerated)) {
          const dropped = elements.filter(isConnectionsEnv);
          if (dropped.length === 0) continue;
          removed.push(...dropped);
          rewritten.push(call);
          const kept = elements.filter((el) => !isConnectionsEnv(el));
          if (kept.length === 1) {
            const local = generated as string;
            edits.push({
              start: prop.getStart(sf),
              end: prop.end,
              text: local === GENERATED ? GENERATED : `${GENERATED}: ${local}`,
            });
          } else {
            edits.push(
              ...(rewriteElements(ts, sf, value, {
                map: (el) => (isConnectionsEnv(el) ? null : el.getText(sf)),
              }) ?? [
                {
                  start: value.getStart(sf),
                  end: value.end,
                  text: `[${kept.map((el) => el.getText(sf)).join(", ")}]`,
                },
              ]),
            );
          }
          continue;
        }
      }
      todos.push({
        pos: prop.getStart(sf),
        say: (line) =>
          `${path}:${line}: defineEnv's fragments is not a list the upgrade can read; make it the generated \`${GENERATED}\`, imported from "${generatedFrom(path)}", followed by any fragment of the app's own, without ${NAME}: \`${GENERATED}\` carries it, and with it listed again defineEnv throws "TOKEN_ENCRYPTION_KEY is defined twice" when the app starts`,
      });
    }
    if (edits.length === 0) return { edits, todos };
    const comments = templateCommentEdits(ts, sf, path, rewritten, COMMENT);
    return {
      edits: [...edits, ...unusedImportEdits(ts, sf, removed)],
      todos: [...todos, ...comments.todos],
    };
  };
}
