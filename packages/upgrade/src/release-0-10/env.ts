// Moves the app's env onto fragments: `defineEnv({ schema: { ...stackEnvSchema, …own }, productionRequired: [...stackProductionRequired, …], groups: { ...stackGroups, … } })` becomes `defineEnv({ fragments: [coreEnv, dbEnv, …], schema: { …own }, … })`, and a bare `stackEnv()` the same with no own fields.
import type * as TS from "typescript";
import { AUTH_ENV, CONNECTIONS_PKG, DB, ENV, NOTIFY } from "../modules.ts";
import {
  applyEdits,
  bindingsOf,
  calls,
  type Edit,
  type FileChange,
  findProperty,
  hasIdentifier,
  importsOf,
  moduleReferences,
  NO_CHANGE,
  propertyName,
  propertyValue,
  rewriteElements,
  type Todo,
  type Ts,
} from "../syntax.ts";
import { ENV_COMMENT, templateCommentEdits } from "./comments.ts";

export type Fragment = { name: string; from: string; vars: readonly string[] };

/** Every fragment an app may list, in the order it lists them, with the module it comes from and the variables it defines. */
export const FRAGMENTS = {
  core: {
    name: "coreEnv",
    from: ENV,
    vars: ["NODE_ENV", "APP_URL", "CRON_SECRET", "HEALTH_TOKEN", "TRUSTED_PROXY_HOPS", "LOG_LEVEL"],
  },
  // From the database package, where the upgrade moves the app's database imports before this edit runs. Its variables are those a 0.9 app's schema took from the stack; `dbEnv` also defines local tooling's opt-ins (ALLOW_REMOTE_DATABASE, ENV_FILE), which 0.11's edit drops from the app's own schema.
  db: {
    name: "dbEnv",
    from: `${DB}/env`,
    vars: ["DATABASE_URL", "DATABASE_URL_UNPOOLED", "PRODUCTION_DATABASE_HOST"],
  },
  // From the connected-accounts package, which 0.13's step adds to an app that uses connected accounts, so an app on 0.9 or 0.10 ends with no import of the core's old path.
  connections: {
    name: "connectionsEnv",
    from: `${CONNECTIONS_PKG}/env`,
    vars: ["TOKEN_ENCRYPTION_KEY"],
  },
  auth: {
    name: "authEnv",
    from: AUTH_ENV,
    vars: [
      "BETTER_AUTH_SECRET",
      "GOOGLE_CLIENT_ID",
      "GOOGLE_CLIENT_SECRET",
      "PREVIEW_SIGN_IN_SECRET",
    ],
  },
  notify: {
    name: "notifyEnv",
    from: NOTIFY,
    vars: ["RESEND_API_KEY", "EMAIL_FROM", "MAGIC_LINK_SINK_PATH"],
  },
} as const satisfies Record<string, Fragment>;

/** The names `@wwchen/stack/env` exported for the one schema the fragments split, each with the property of `defineEnv`'s options it filled. */
const SPLIT = new Map<string, string | undefined>([
  ["stackEnvSchema", "schema"],
  ["stackProductionRequired", "productionRequired"],
  ["stackGroups", "groups"],
  ["stackEnv", undefined],
  ["StackEnv", undefined],
]);

/** The order Biome sorts import specifiers in: `/` before every other character. */
const sortKey = (specifier: string) => specifier.replaceAll("/", "\u0000");

/** The rewrite of one file that imports the split names from `@wwchen/stack/env`: every use moves to `fragments`, or, when any use is in another shape, nothing changes and each such use is a line to do by hand, which asks for the env `target` words for the file. */
export function envEdit(fragments: Fragment[], target: (path: string) => string) {
  const list = `fragments: [${fragments.map((f) => f.name).join(", ")}]`;
  return (ts: Ts, sf: TS.SourceFile, path: string): FileChange => {
    if (!sf.text.includes(ENV)) return NO_CHANGE;
    const decls = importsOf(ts, sf, ENV);
    /** Each local name bound to a split name, to that name. */
    const split = new Map<string, string>();
    for (const decl of decls) {
      const bindings = decl.importClause?.namedBindings;
      if (bindings && ts.isNamedImports(bindings)) {
        for (const el of bindings.elements) {
          const name = (el.propertyName ?? el.name).text;
          if (SPLIT.has(name)) split.set(el.name.text, name);
        }
      }
    }
    const todo = (node: TS.Node, say: (line: number) => string): Todo => ({
      pos: node.getStart(sf),
      say,
    });
    const byHand = `move it onto ${target(path)} by hand`;
    const elsewhere = elsewhereUses(ts, sf, decls).map(([node, names]) =>
      todo(
        node,
        (line) =>
          `${path}:${line}: ${names.join(", ")} ${names.length === 1 ? "is" : "are"} not exported by ${ENV} in this release; ${byHand}`,
      ),
    );
    if (split.size === 0) return { edits: [], todos: elsewhere };
    const defineEnv = bindingsOf(ts, sf, ENV, "defineEnv");

    // Every use of a split name must sit where the rewrite knows it: spread into (or the whole of) its property of defineEnv's options, or `stackEnv(source?)` called.
    const others: Todo[] = [];
    const uses = new Map<TS.CallExpression, Map<TS.ObjectLiteralElementLike, TS.Node[]>>();
    const stackEnvCalls: TS.CallExpression[] = [];
    const isImport = (id: TS.Identifier) => ts.isImportSpecifier(id.parent);
    const visit = (node: TS.Node): void => {
      if (ts.isIdentifier(node) && split.has(node.text) && !isImport(node)) {
        const name = split.get(node.text) as string;
        const where = placeOf(node, SPLIT.get(name));
        if (where === "call") stackEnvCalls.push(node.parent as TS.CallExpression);
        else if (where) {
          const props = uses.get(where.call) ?? new Map();
          props.set(where.prop, [...(props.get(where.prop) ?? []), where.element]);
          uses.set(where.call, props);
        } else if (name === "StackEnv") {
          others.push(
            todo(
              node,
              (line) =>
                `${path}:${line}: StackEnv is not exported by ${ENV}; use the type of the app's env (typeof env)`,
            ),
          );
        } else {
          others.push(
            todo(
              node,
              (line) =>
                `${path}:${line}: ${name} is in a shape the upgrade does not rewrite; ${byHand}`,
            ),
          );
        }
      }
      ts.forEachChild(node, visit);
    };
    /** Where a use of a split name sits: an element of (or the value of) its property of a `defineEnv` call's options, or the callee of `stackEnv(…)`. */
    function placeOf(id: TS.Identifier, property: string | undefined) {
      const parent = id.parent;
      if (property === undefined) {
        return ts.isCallExpression(parent) &&
          parent.expression === id &&
          parent.arguments.length <= 1
          ? ("call" as const)
          : undefined;
      }
      let prop: TS.Node = parent;
      let element: TS.Node = id;
      if (ts.isSpreadAssignment(parent) || ts.isSpreadElement(parent)) {
        element = parent;
        let container: TS.Node = parent.parent;
        while (ts.isAsExpression(container.parent) || ts.isSatisfiesExpression(container.parent)) {
          container = container.parent;
        }
        prop = container.parent;
      }
      if (!ts.isPropertyAssignment(prop) || propertyName(ts, prop) !== property) return undefined;
      const options = prop.parent;
      const call = options.parent;
      if (!ts.isCallExpression(call) || call.arguments[0] !== options) return undefined;
      if (!calls(ts, call, "defineEnv", defineEnv)) return undefined;
      return { call, prop, element };
    }
    visit(sf);
    if (others.length + elsewhere.length > 0) {
      return { edits: [], todos: [...elsewhere, ...others] };
    }
    // Imported and never used: only the import goes, and no fragment comes in for it.
    if (uses.size === 0 && stackEnvCalls.length === 0) {
      return { edits: decls.flatMap((decl) => withoutSplit(ts, sf, decl, split) ?? []), todos: [] };
    }

    const edits: Edit[] = [];
    const todos: Todo[] = [];
    for (const [call, props] of uses) {
      const options = call.arguments[0] as TS.ObjectLiteralExpression;
      if (findProperty(ts, options, "fragments")) {
        return {
          edits: [],
          todos: [
            todo(
              call,
              (line) =>
                `${path}:${line}: defineEnv has fragments and spreads the stack's schema too; ${byHand}`,
            ),
          ],
        };
      }
      // An app field a fragment defines too is removed when it is a plain string: the fragment's own definition takes its place.
      const schemaProp = findProperty(ts, options, "schema");
      const schemaValue = schemaProp && propertyValue(ts, schemaProp);
      const dropped = new Map<TS.Node, { name: string; by: Fragment; fallback?: string }>();
      if (schemaProp && schemaValue && ts.isObjectLiteralExpression(schemaValue)) {
        for (const field of schemaValue.properties) {
          const name = propertyName(ts, field);
          const by = fragments.find((f) => name !== undefined && f.vars.includes(name));
          const plain =
            by && ts.isPropertyAssignment(field)
              ? plainString(ts, sf, field.initializer, zodNames(ts, sf))
              : undefined;
          if (name !== undefined && by && plain) dropped.set(field, { name, by, ...plain });
        }
        if (dropped.size > 0 && !props.has(schemaProp)) props.set(schemaProp, []);
      }
      const removed = new Set<TS.Node>();
      const rewritten = new Map<TS.Node, { text: string; edits: Edit[] }>();
      for (const [prop, elements] of props) {
        const drop = (el: TS.Node) => elements.includes(el) || dropped.has(el);
        const value = propertyValue(ts, prop);
        if (!value || elements.includes(value)) {
          removed.add(prop);
          continue;
        }
        const container = value as TS.ObjectLiteralExpression | TS.ArrayLiteralExpression;
        const all = ts.isObjectLiteralExpression(container)
          ? container.properties
          : container.elements;
        if (all.every(drop)) {
          removed.add(prop);
          continue;
        }
        const inner = rewriteElements(ts, sf, container, {
          map: (el) => (drop(el) ? null : el.getText(sf)),
        });
        if (!inner)
          return {
            edits: [],
            todos: [
              todo(
                prop,
                (line) => `${path}:${line}: the upgrade cannot lay out this list; ${byHand}`,
              ),
            ],
          };
        const start = prop.getStart(sf);
        const shifted = inner.map((e) => ({ ...e, start: e.start - start, end: e.end - start }));
        rewritten.set(prop, { text: applyEdits(prop.getText(sf), shifted), edits: inner });
      }
      const outer = rewriteElements(ts, sf, options, {
        map: (prop) => (removed.has(prop) ? null : (rewritten.get(prop)?.text ?? prop.getText(sf))),
        prepend: [list],
      });
      if (!outer)
        return {
          edits: [],
          todos: [
            todo(
              call,
              (line) =>
                `${path}:${line}: the upgrade cannot lay out defineEnv's options; ${byHand}`,
            ),
          ],
        };
      // A property rewritten on its own keeps its inner splices rather than one replacement, so a line inside it is still counted where it lands.
      const spliced = (edit: Edit) =>
        [...rewritten].find(
          ([prop]) => edit.start === prop.getStart(sf) && edit.end === prop.end,
        )?.[1].edits;
      edits.push(...outer.flatMap((edit) => spliced(edit) ?? [edit]));

      // A removed field's default, and a comment that described it, are the app's to carry over.
      for (const [field, { name, by, fallback }] of dropped) {
        const described =
          (ts.getLeadingCommentRanges(sf.text, field.getFullStart()) ?? []).length > 0;
        if (fallback === undefined && !described) continue;
        const parts = [
          ...(fallback === undefined
            ? []
            : [
                `its default, ${fallback}, no longer applies: set that value in the environment wherever the app relies on it`,
              ]),
          ...(described ? ["the comment that was above it stays: remove or reword it"] : []),
        ];
        todos.push(
          todo(
            call,
            (line) =>
              `${path}:${line}: ${name} is defined by ${by.name}, so the upgrade removed the app's own field; ${parts.join("; ")}`,
          ),
        );
      }
      // Any other app variable a fragment defines too fails at startup until someone keeps one.
      const schema = schemaProp;
      const own = schema && !removed.has(schema) ? propertyValue(ts, schema) : undefined;
      if (own && ts.isObjectLiteralExpression(own)) {
        for (const field of own.properties) {
          if (dropped.has(field)) continue;
          const name = propertyName(ts, field);
          const by = fragments.find((f) => name !== undefined && f.vars.includes(name));
          if (by)
            todos.push(
              todo(
                field,
                (line) =>
                  `${path}:${line}: ${name} is defined by ${by.name}: remove the app's own, and set its value in the environment`,
              ),
            );
        }
      }
    }

    const defineLocal = [...defineEnv.locals][0] ?? "defineEnv";
    for (const call of stackEnvCalls) {
      const source = call.arguments[0] ? `, ${call.arguments[0].getText(sf)}` : "";
      edits.push({
        start: call.getStart(sf),
        end: call.end,
        text: `${defineLocal}({ ${list} }${source})`,
      });
    }

    const imports = importEdits(
      ts,
      sf,
      decls,
      split,
      fragments,
      defineEnv.locals.size === 0 && stackEnvCalls.length > 0,
    );
    if ("todo" in imports)
      return {
        edits: [],
        todos: [todo(imports.at, (line) => `${path}:${line}: ${imports.todo}; ${byHand}`)],
      };
    // The template's comment on the call says the stack gives the variables; the fragments make that false.
    const comment = templateCommentEdits(
      ts,
      sf,
      path,
      [...uses.keys(), ...stackEnvCalls],
      ENV_COMMENT,
    );
    edits.push(...comment.edits);
    todos.push(...comment.todos);
    return { edits: [...edits, ...imports.edits], todos };
  };
}

/** The names a file gives zod's `z`: a named, namespace or default import of `zod` or `zod/v4`. */
function zodNames(ts: Ts, sf: TS.SourceFile): Set<string> {
  const names = new Set<string>();
  for (const module of ["zod", "zod/v4"]) {
    const { locals, namespaces } = bindingsOf(ts, sf, module, "z");
    for (const name of [...locals, ...namespaces]) names.add(name);
    for (const decl of importsOf(ts, sf, module)) {
      const name = decl.importClause?.name;
      if (name && !decl.importClause?.isTypeOnly) names.add(name.text);
    }
  }
  return names;
}

/** Whether `expr` is a plain string field: `z.string()`, with at most an `.optional()` and a `.default()` of a string literal. Its default's text, when it has one. */
function plainString(
  ts: Ts,
  sf: TS.SourceFile,
  expr: TS.Expression,
  zod: ReadonlySet<string>,
): { fallback?: string } | undefined {
  let fallback: string | undefined;
  let optional = false;
  let at: TS.Expression = expr;
  while (ts.isCallExpression(at) && ts.isPropertyAccessExpression(at.expression)) {
    const method = at.expression.name.text;
    const target = at.expression.expression;
    const [arg, ...rest] = at.arguments;
    if (method === "string" && !arg && ts.isIdentifier(target) && zod.has(target.text)) {
      return fallback === undefined ? {} : { fallback };
    }
    if (method === "default" && fallback === undefined && arg && rest.length === 0) {
      if (!ts.isStringLiteralLike(arg)) return undefined;
      fallback = arg.getText(sf);
    } else if (method === "optional" && !optional && !arg) {
      optional = true;
    } else {
      return undefined;
    }
    at = target;
  }
  return undefined;
}

/** `@wwchen/stack/env`'s imports without the split names, with `coreEnv` (and `defineEnv` when a `stackEnv()` call needs it), and an import for each other fragment the file does not import yet, in Biome's order. */
function importEdits(
  ts: Ts,
  sf: TS.SourceFile,
  decls: TS.ImportDeclaration[],
  split: Map<string, string>,
  fragments: Fragment[],
  needsDefine: boolean,
): { edits: Edit[] } | { todo: string; at: TS.Node } {
  const first = decls.find((decl) => {
    const bindings = decl.importClause?.namedBindings;
    return (
      bindings &&
      ts.isNamedImports(bindings) &&
      bindings.elements.some((el) => split.has(el.name.text))
    );
  }) as TS.ImportDeclaration;
  if (first.importClause?.isTypeOnly)
    return { todo: `${ENV} is imported as types only`, at: first };
  const literal = first.moduleSpecifier as TS.StringLiteral;
  const quote = sf.text[literal.getStart(sf)] as string;
  const imported = (f: Fragment) =>
    importsOf(ts, sf, f.from).some((decl) => {
      const bindings = decl.importClause?.namedBindings;
      return (
        bindings &&
        ts.isNamedImports(bindings) &&
        bindings.elements.some((el) => el.name.text === f.name)
      );
    });
  const added = fragments.filter((f) => !imported(f));
  const clash = added.find((f) => hasIdentifier(ts, sf, new Set([f.name])));
  if (clash) return { todo: `the file already names ${clash.name}`, at: first };

  const edits: Edit[] = [];
  const lines: [specifier: string, text: string][] = [];
  for (const decl of decls) {
    const bindings = decl.importClause?.namedBindings;
    if (!bindings || !ts.isNamedImports(bindings)) continue;
    if (decl !== first) {
      const edit = withoutSplit(ts, sf, decl, split);
      if (edit) edits.push(edit);
      continue;
    }
    const kept = bindings.elements
      .filter((el) => !split.has(el.name.text))
      .map((el) => el.getText(sf));
    for (const f of added.filter((f) => f.from === ENV)) kept.push(f.name);
    if (needsDefine) kept.push("defineEnv");
    kept.sort((a, b) => (a < b ? -1 : 1));
    const start = decl.getStart(sf);
    lines.push([
      ENV,
      `import ${decl.importClause?.name ? `${decl.importClause.name.text}, ` : ""}{ ${kept.join(", ")} } from ${quote}${ENV}${quote};`,
    ]);
    for (const f of added.filter((f) => f.from !== ENV)) {
      lines.push([f.from, `import { ${f.name} } from ${quote}${f.from}${quote};`]);
    }
    lines.sort(([a], [b]) => (sortKey(a) < sortKey(b) ? -1 : 1));
    edits.push({ start, end: decl.end, text: lines.map(([, text]) => text).join("\n") });
  }
  return { edits };
}

/** An import of `@wwchen/stack/env` without the split names it binds: their names dropped, or the whole declaration when it binds nothing else. Undefined when it binds none of them. */
function withoutSplit(
  ts: Ts,
  sf: TS.SourceFile,
  decl: TS.ImportDeclaration,
  split: Map<string, string>,
): Edit | undefined {
  const clause = decl.importClause;
  const bindings = clause?.namedBindings;
  if (!clause || !bindings || !ts.isNamedImports(bindings)) return undefined;
  const kept = bindings.elements.filter((el) => !split.has(el.name.text));
  if (kept.length === bindings.elements.length) return undefined;
  if (kept.length > 0) {
    const names = kept.map((el) => el.getText(sf)).join(", ");
    return { start: bindings.getStart(sf), end: bindings.end, text: `{ ${names} }` };
  }
  // `import x, { split }` keeps its default import.
  if (clause.name) return { start: clause.name.end, end: bindings.end, text: "" };
  const end = sf.text[decl.end] === "\n" ? decl.end + 1 : decl.end;
  return { start: decl.getStart(sf), end, text: "" };
}

/** Each place the file reaches a split name other than through a named import: a re-export from `@wwchen/stack/env`, or a namespace import read by name (`ns.stackEnvSchema`). */
function elsewhereUses(
  ts: Ts,
  sf: TS.SourceFile,
  decls: TS.ImportDeclaration[],
): [TS.Node, string[]][] {
  const found: [TS.Node, string[]][] = [];
  for (const { literal, declaration } of moduleReferences(ts, sf)) {
    if (literal.text !== ENV || !declaration || !ts.isExportDeclaration(declaration)) continue;
    const clause = declaration.exportClause;
    if (!clause || !ts.isNamedExports(clause)) continue;
    const names = clause.elements
      .map((el) => (el.propertyName ?? el.name).text)
      .filter((name) => SPLIT.has(name));
    if (names.length > 0) found.push([declaration, names]);
  }
  const namespaces = new Set(
    decls.flatMap((decl) => {
      const bindings = decl.importClause?.namedBindings;
      return bindings && ts.isNamespaceImport(bindings) ? [bindings.name.text] : [];
    }),
  );
  if (namespaces.size === 0) return found;
  const visit = (node: TS.Node): void => {
    if (
      ts.isPropertyAccessExpression(node) &&
      ts.isIdentifier(node.expression) &&
      namespaces.has(node.expression.text) &&
      SPLIT.has(node.name.text)
    ) {
      found.push([node, [node.name.text]]);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}
