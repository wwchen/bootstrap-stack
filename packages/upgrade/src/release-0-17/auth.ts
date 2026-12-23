// The app's auth object takes sign-in's settings as `config: authConfig`, imported from the module `stack sync` writes from `stack.config.ts`: in place of the `assume` it imports from `src/lib/assume.ts`, or added where a call has neither. `config` is required, so an app without it fails typecheck. An `assume` from anywhere else, a `src/lib/assume.ts` of the app's own among them, is the app's own choice, which moves to `stack.config.ts` by hand. Any other use of the stack's `src/lib/assume.ts`, which `stack sync` deletes, moves by hand too.
import type * as TS from "typescript";
import { AUTH } from "../modules.ts";
import { ASSUME_FILE, GENERATED_SETTINGS } from "../paths.ts";
import { unusedImportEdits } from "../release-0-11/env.ts";
import {
  bindingsOf,
  callsOf,
  type Edit,
  type FileChange,
  findProperty,
  hasIdentifier,
  moduleReferences,
  NO_CHANGE,
  namesModule,
  objectArgument,
  propertyName,
  relativeImport,
  rewriteElements,
  type Todo,
  type Ts,
  unwrap,
} from "../syntax.ts";

const CONFIG = "config";
const AUTH_CONFIG = "authConfig";
const ASSUME = "assume";

/** The template's comment on `config`, in a file that imports the settings from `from`. */
const configComment = (from: string) =>
  `// \`stack.config.ts\`'s settings for sign-in, which \`stack sync\` writes to \`${from}\`: the sign-in page's address, the pages anyone may see, and who may view the app as a user, impersonate someone and sign in without mail.`;
/** The comment the stack wrote on `assume`, in a file that imports it from `from`. */
const assumeComment = (from: string) =>
  `// Who may view the app as a user, impersonate someone and sign in without mail: \`stack.config.ts\`'s settings, which \`stack sync\` writes to \`${from}\`.`;

/** The rewrite of each `createAuth` call from `@wwchen/stack-auth` without `config`. A call it cannot rewrite is a line to do by hand; in a file with none, so is an import of the stack's `src/lib/assume.ts` that is left. `read`: a file of the app's; `recorded`: the paths its stack.files.json names. */
export function authConfigEdit(
  read: (path: string) => string | undefined,
  recorded: ReadonlySet<string>,
) {
  // `stack sync` deletes only a file it recorded: one its record does not name is the app's own, and stays. With no file there, an import names the stack's: the app has yet to run its first `stack sync`, or ran the one that deletes it.
  const assumeIsStacks = recorded.has(ASSUME_FILE) || read(ASSUME_FILE) === undefined;
  return (ts: Ts, sf: TS.SourceFile, path: string): FileChange => {
    if (!sf.text.includes("createAuth") && !sf.text.includes(ASSUME)) return NO_CHANGE;
    const from = relativeImport(path, GENERATED_SETTINGS);
    const edits: Edit[] = [];
    const todos: Todo[] = [];
    const byHand = (node: TS.Node, what: string) =>
      todos.push({ pos: node.getStart(sf), say: (line) => `${path}:${line}: ${what}` });
    const pass = `\`${CONFIG}: ${AUTH_CONFIG}\`, imported from "${from}"`;

    const stackAssume = assumeIsStacks ? boundTo(ts, sf, path, ASSUME_FILE, ASSUME) : NOTHING_BOUND;
    const createAuth = bindingsOf(ts, sf, AUTH, "createAuth");
    const replacing: { options: TS.ObjectLiteralExpression; assume: TS.Node }[] = [];
    const adding: TS.ObjectLiteralExpression[] = [];
    // Calls may share one object of options, which is read once.
    const seen = new Set<TS.Node>();
    for (const call of callsOf(ts, sf, "createAuth", createAuth)) {
      const options = objectArgument(ts, sf, call.arguments[0]);
      if (options && (seen.has(options) || findProperty(ts, options, CONFIG))) continue;
      if (options) seen.add(options);
      const assume = options && findProperty(ts, options, ASSUME);
      if (assume) {
        if (isBound(ts, assume, ASSUME, stackAssume)) replacing.push({ options, assume });
        else {
          byHand(
            assume,
            `createAuth's ${ASSUME} is not the settings \`stack sync\` wrote: move them to authSettings({ ${ASSUME} }) in stack.config.ts, and pass createAuth ${pass}`,
          );
        }
      } else if (!options || options.properties.some((p) => propertyName(ts, p) === undefined)) {
        byHand(
          call,
          `createAuth's options are not an object the upgrade can read; pass it ${pass}, which \`stack sync\` writes from stack.config.ts's settings`,
        );
      } else adding.push(options);
    }

    // A name the file already binds `authConfig` to, or a new import of it, which needs the name free.
    const [bound] = boundTo(ts, sf, path, GENERATED_SETTINGS, AUTH_CONFIG).locals;
    if (bound === undefined && hasIdentifier(ts, sf, new Set([AUTH_CONFIG]))) {
      for (const options of [...replacing.map(({ options }) => options), ...adding]) {
        byHand(
          options,
          `the file already names something \`${AUTH_CONFIG}\`; pass createAuth, as \`${CONFIG}\`, the settings \`stack sync\` writes from stack.config.ts, \`${AUTH_CONFIG}\` from "${from}", under another name`,
        );
      }
    } else {
      const local = bound ?? AUTH_CONFIG;
      const property = local === CONFIG ? CONFIG : `${CONFIG}: ${local}`;
      // The template names the file from `src/lib/auth.ts`, and 0.14's step named it from the file it edited.
      const written = ["./assume.ts", relativeImport(path, ASSUME_FILE)].map(assumeComment);
      for (const { assume } of replacing) {
        edits.push({ start: assume.getStart(sf), end: assume.end, text: property });
        for (const { pos, end } of ts.getLeadingCommentRanges(sf.text, assume.getFullStart()) ??
          []) {
          if (written.includes(sf.text.slice(pos, end))) {
            edits.push({ start: pos, end, text: configComment(from) });
          }
        }
      }
      for (const options of adding) {
        const multiline = sf.text.slice(options.getStart(sf), options.end).includes("\n");
        const first = options.properties[0];
        const append =
          multiline && first
            ? `${configComment(from)}\n${indentOf(sf, first.getStart(sf))}${property}`
            : property;
        const rewrite = rewriteElements(ts, sf, options, { append: [append] });
        if (rewrite) edits.push(...rewrite);
        else {
          byHand(
            options,
            `pass createAuth ${pass}, which \`stack sync\` writes from stack.config.ts's settings`,
          );
        }
      }
      if (edits.length > 0 && bound === undefined)
        edits.push(importEdit(ts, sf, AUTH_CONFIG, from));
      const removed = replacing.map(({ assume }) => assume);
      edits.push(...unusedImportEdits(ts, sf, removed));
    }

    // One line a file: what is said of its createAuth call covers the import the call reads.
    if (assumeIsStacks && todos.length === 0) {
      const left = moduleReferences(ts, sf).find(
        ({ literal }) =>
          namesModule(path, literal.text, ASSUME_FILE) &&
          !edits.some((edit) => edit.start <= literal.pos && literal.end <= edit.end),
      );
      if (left) {
        byHand(
          left.literal,
          `${ASSUME_FILE} goes: take \`${AUTH_CONFIG}.${ASSUME}\` from "${from}"`,
        );
      }
    }
    return { edits, todos };
  };
}

type Bindings = ReturnType<typeof bindingsOf>;
const NOTHING_BOUND: Bindings = { locals: new Set(), namespaces: new Set() };

/** What the file binds the export `name` of the app's file `target` to, over every specifier it imports it by. */
function boundTo(ts: Ts, sf: TS.SourceFile, path: string, target: string, name: string): Bindings {
  const bound: Bindings = { locals: new Set(), namespaces: new Set() };
  const specifiers = new Set(moduleReferences(ts, sf).map(({ literal }) => literal.text));
  for (const specifier of specifiers) {
    if (!namesModule(path, specifier, target)) continue;
    const { locals, namespaces } = bindingsOf(ts, sf, specifier, name);
    for (const local of locals) bound.locals.add(local);
    for (const namespace of namespaces) bound.namespaces.add(namespace);
  }
  return bound;
}

/** Whether a property's value is one of `name`'s bindings: the name itself, or `name` read from a namespace. */
function isBound(
  ts: Ts,
  prop: TS.ObjectLiteralElementLike,
  name: string,
  { locals, namespaces }: Bindings,
): boolean {
  if (ts.isShorthandPropertyAssignment(prop)) return locals.has(prop.name.text);
  if (!ts.isPropertyAssignment(prop)) return false;
  const value = unwrap(ts, prop.initializer);
  if (ts.isIdentifier(value)) return locals.has(value.text);
  return (
    ts.isPropertyAccessExpression(value) &&
    ts.isIdentifier(value.expression) &&
    namespaces.has(value.expression.text) &&
    value.name.text === name
  );
}

/** `import { name } from "from";` among the file's imports: before the first relative one that sorts after it, else after the last. */
function importEdit(ts: Ts, sf: TS.SourceFile, name: string, from: string): Edit {
  const imports = sf.statements.filter(ts.isImportDeclaration);
  const quote = imports[0] ? (sf.text[imports[0].moduleSpecifier.getStart(sf)] as string) : '"';
  const line = `import { ${name} } from ${quote}${from}${quote};`;
  const specifier = (decl: TS.ImportDeclaration) =>
    ts.isStringLiteral(decl.moduleSpecifier) ? decl.moduleSpecifier.text : "";
  const before = imports.find((decl) => specifier(decl).startsWith(".") && specifier(decl) > from);
  if (before) {
    const at = before.getStart(sf);
    return { start: at, end: at, text: `${line}\n` };
  }
  const last = imports.at(-1);
  if (last) return { start: last.end, end: last.end, text: `\n${line}` };
  return { start: 0, end: 0, text: `${line}\n` };
}

/** The whitespace before `pos` on its line. */
function indentOf(sf: TS.SourceFile, pos: number): string {
  return sf.text.slice(sf.text.lastIndexOf("\n", pos - 1) + 1, pos);
}
