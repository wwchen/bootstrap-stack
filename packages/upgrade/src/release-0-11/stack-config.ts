// `stack.config.ts` holds only the settings the app gives its packages, which package.json lists: 0.10's `defineStack({ packages: [...] })` becomes `defineStack({ settings: [...] })`, auth's `authCommands({ auth })` becoming `authSettings({ auth })` with its loader as it is, and the file goes when no package takes settings. An app that lists auth and has no config gets the template's, and one whose config names no `authCommands` gets the template's loader.
import type * as TS from "typescript";
import { AUTH, STACK, stackEntry } from "../modules.ts";
import { AUTH_FILE, STACK_CONFIG } from "../paths.ts";
import {
  applyEdits,
  bindingsOf,
  calls,
  type Edit,
  findProperty,
  hasConflictMarkers,
  importsOf,
  lineOf,
  parse,
  propertyValue,
  rewriteElements,
  syntaxError,
  type Ts,
  unwrap,
} from "../syntax.ts";

/** The header 0.10's template wrote, and this release's. */
const HEADER_010 =
  "// The packages this app composes, for the `stack` CLI: their commands, build steps and doctor checks, and the marked blocks `stack sync-blocks` writes into AGENTS.md, CLAUDE.md, .gitignore and .env.example. Scaffolded once; the app's own from then on.";
const HEADER =
  "// The settings this app gives the stack packages its package.json lists: the `stack` CLI finds the packages there, and `stack sync` writes their marked blocks into AGENTS.md, CLAUDE.md, .gitignore and .env.example. Scaffolded once; the app's own from then on.";
const AUTH_STACK = stackEntry(AUTH);
const LOADER = `() => import("./${AUTH_FILE}").then((m) => m.auth)`;
/** The config the template writes for an app with sign-in. */
const TEMPLATE = `${HEADER}
import { defineStack } from "${STACK}";
import { authSettings } from "${AUTH_STACK}";

export default defineStack({
  settings: [authSettings({ auth: ${LOADER} })],
});
`;
const SETTINGS_BY_HAND = `defineStack({ settings: [authSettings({ auth: () => import("<the file>").then((m) => m.<its auth object>) })] }), with authSettings from "${AUTH_STACK}"`;

export type ConfigStep = {
  /** The config's text as the step leaves it; null when the step deletes it. Undefined when it changes nothing. */
  text?: string | null;
  /** What the step did, worded for the run's summary. */
  said?: string;
  todos: string[];
};

/** A `@wwchen/stack-*` package's `/stack` entry. */
const isStackEntry = (specifier: string) => /^@wwchen\/stack-[\w-]+\/stack$/.test(specifier);

/** The step for the app's stack.config.ts: rewritten, written, deleted, or left. Whatever it cannot rewrite leaves the file as it is and is a line to do by hand. */
export function stackConfigStep(
  ts: Ts,
  read: (path: string) => string | undefined,
  lists: (pkg: string) => boolean,
): ConfigStep {
  const text = read(STACK_CONFIG);
  if (text === undefined) {
    if (!lists(AUTH)) return { todos: [] };
    const missing = authMissing(ts, read);
    if (missing) {
      return {
        todos: [
          `${STACK_CONFIG}: the app lists ${AUTH}, and ${missing}; write a ${STACK_CONFIG} whose default export is ${SETTINGS_BY_HAND}, or every \`stack\` command refuses to run`,
        ],
      };
    }
    return { text: TEMPLATE, said: `${STACK_CONFIG}: written, with ${AUTH}'s settings`, todos: [] };
  }
  if (hasConflictMarkers(text)) {
    return { todos: [`${STACK_CONFIG}: resolve the merge conflict, then run the upgrade again`] };
  }
  const sf = parse(ts, STACK_CONFIG, text);
  const todo = (node: TS.Node | undefined, what: string): ConfigStep => ({
    todos: [`${STACK_CONFIG}:${lineOf(text, node ? node.getStart(sf) : 0)}: ${what}`],
  });
  const broken = syntaxError(ts, sf);
  if (broken) {
    return {
      todos: [
        `${STACK_CONFIG}:${lineOf(text, broken.pos)}: does not parse (${broken.message}); fix it, then run the upgrade again`,
      ],
    };
  }

  const defineStack = bindingsOf(ts, sf, STACK, "defineStack");
  const exported = sf.statements.find(ts.isExportAssignment);
  const call = exported && unwrap(ts, exported.expression);
  const options =
    call && ts.isCallExpression(call) && calls(ts, call, "defineStack", defineStack)
      ? call.arguments[0]
      : undefined;
  const packages =
    options && ts.isObjectLiteralExpression(options)
      ? findProperty(ts, options, "packages")
      : undefined;
  // 0.10's factories are named imports of each package's `/stack` entry; this release's entries export only a default factory and auth's `authSettings`.
  const oldImports = sf.statements.filter(
    (s): s is TS.ImportDeclaration =>
      ts.isImportDeclaration(s) &&
      ts.isStringLiteral(s.moduleSpecifier) &&
      isStackEntry(s.moduleSpecifier.text) &&
      !s.importClause?.isTypeOnly &&
      !!s.importClause?.namedBindings &&
      ts.isNamedImports(s.importClause.namedBindings) &&
      s.importClause.namedBindings.elements.some(
        (el) => !el.isTypeOnly && (el.propertyName ?? el.name).text !== "authSettings",
      ),
  );
  const rewrite = `make its default export ${SETTINGS_BY_HAND} for each package that takes settings (sign-in alone in this release), and delete the file when none does: the packages come from package.json`;
  if (!packages) {
    if (oldImports.length === 0) return { todos: [] };
    return todo(oldImports[0], `it imports 0.10's package factories by name; ${rewrite}`);
  }
  const optionsObject = options as TS.ObjectLiteralExpression;
  if (optionsObject.properties.length !== 1) {
    return todo(optionsObject, `defineStack has options besides packages; ${rewrite}`);
  }
  const list = propertyValue(ts, packages);
  if (!list || !ts.isArrayLiteralExpression(list)) {
    return todo(packages, `its packages are not a list the upgrade can read; ${rewrite}`);
  }

  // Each package's factory, by the local name the file binds it to, with the entry it comes from.
  const factories = new Map<string, { from: string; name: string }>();
  for (const decl of oldImports) {
    const bindings = decl.importClause?.namedBindings as TS.NamedImports;
    for (const el of bindings.elements) {
      factories.set(el.name.text, {
        from: (decl.moduleSpecifier as TS.StringLiteral).text,
        name: (el.propertyName ?? el.name).text,
      });
    }
  }
  const settings: string[] = [];
  for (const element of list.elements) {
    const factory =
      ts.isCallExpression(element) && ts.isIdentifier(element.expression)
        ? factories.get(element.expression.text)
        : undefined;
    if (!factory)
      return todo(element, `the upgrade does not know this entry of packages; ${rewrite}`);
    const args = (element as TS.CallExpression).arguments;
    if (factory.from === AUTH_STACK && factory.name === "authCommands") {
      const [arg] = args;
      const auth =
        arg && args.length === 1 && ts.isObjectLiteralExpression(arg)
          ? findProperty(ts, arg, "auth")
          : undefined;
      if (!auth || (arg as TS.ObjectLiteralExpression).properties.length !== 1) {
        return todo(element, `authCommands is not given one \`auth\` loader; ${rewrite}`);
      }
      settings.push(`authSettings(${(arg as TS.Expression).getText(sf)})`);
    } else if (args.length > 0) {
      return todo(
        element,
        `${factory.name}() is given options, which no package takes in this release; ${rewrite}`,
      );
    }
  }
  // A name the file still uses outside packages would be left dangling.
  const inPackages = (node: TS.Node) => node.pos >= list.pos && node.end <= list.end;
  const stray = [...factories.keys()].find((local) => usedOutside(ts, sf, local, inPackages));
  if (stray) return todo(oldImports[0], `${stray} is used outside packages; ${rewrite}`);

  // An app that lists auth gives it settings whatever its packages named: auth's `/stack` entry refuses to load without them.
  if (settings.length === 0 && lists(AUTH)) {
    const missing = authMissing(ts, read);
    if (missing) {
      return todo(
        packages,
        `the app lists ${AUTH}, and ${missing}; make its default export ${SETTINGS_BY_HAND}, or every \`stack\` command refuses to run`,
      );
    }
    settings.push(`authSettings({ auth: ${LOADER} })`);
  }
  if (settings.length === 0) {
    const own = sf.statements.find(
      (s) =>
        s !== exported &&
        !(
          ts.isImportDeclaration(s) &&
          ts.isStringLiteral(s.moduleSpecifier) &&
          (s.moduleSpecifier.text === STACK || isStackEntry(s.moduleSpecifier.text))
        ),
    );
    if (own) {
      return todo(
        own,
        `no package the app lists takes settings, so the stack needs no ${STACK_CONFIG}; move the app's own code out of it, then delete it`,
      );
    }
    return {
      text: null,
      said: `${STACK_CONFIG}: deleted: the packages come from package.json, and none of them takes settings`,
      todos: [],
    };
  }

  const edits: Edit[] = [];
  const property = rewriteElements(ts, sf, optionsObject, {
    map: () => `settings: [${settings.join(", ")}]`,
  });
  if (!property)
    return todo(optionsObject, `the upgrade cannot lay out defineStack's options; ${rewrite}`);
  edits.push(...property);
  // The factories' imports go; auth's entry gives authSettings in their place, or a new import of it follows the stack's.
  let authImport = false;
  for (const decl of oldImports) {
    const from = (decl.moduleSpecifier as TS.StringLiteral).text;
    const bindings = decl.importClause?.namedBindings as TS.NamedImports;
    const kept = bindings.elements
      .filter((el) => !factories.has(el.name.text) || el.isTypeOnly)
      .map((el) => el.getText(sf));
    if (from === AUTH_STACK && !authImport) {
      authImport = true;
      kept.push("authSettings");
    }
    const end = text[decl.end] === "\n" ? decl.end + 1 : decl.end;
    const quote = text[decl.moduleSpecifier.getStart(sf)] as string;
    edits.push({
      start: decl.getStart(sf),
      end: kept.length > 0 ? decl.end : end,
      text:
        kept.length > 0 ? `import { ${kept.sort().join(", ")} } from ${quote}${from}${quote};` : "",
    });
  }
  if (!authImport) {
    const anchor = importsOf(ts, sf, STACK)[0];
    if (!anchor) return todo(packages, `the upgrade cannot place authSettings' import; ${rewrite}`);
    const quote = text[anchor.moduleSpecifier.getStart(sf)] as string;
    edits.push({
      start: anchor.end,
      end: anchor.end,
      text: `\nimport { authSettings } from ${quote}${AUTH_STACK}${quote};`,
    });
  }
  // The template's header says the file lists the packages; this release's says it gives their settings.
  for (const range of ts.getLeadingCommentRanges(text, 0) ?? []) {
    if (text.slice(range.pos, range.end) === HEADER_010) {
      edits.push({ start: range.pos, end: range.end, text: HEADER });
    }
  }
  return {
    text: applyEdits(text, edits),
    said: `${STACK_CONFIG}: rewritten to give ${AUTH} its settings; the packages come from package.json`,
    todos: [],
  };
}

/** Why the app's auth object cannot be loaded from `src/lib/auth.ts`, or undefined when it can. */
function authMissing(ts: Ts, read: (path: string) => string | undefined): string | undefined {
  const auth = read(AUTH_FILE);
  if (auth === undefined) return `has no ${AUTH_FILE}`;
  return exportsAuth(ts, parse(ts, AUTH_FILE, auth))
    ? undefined
    : `${AUTH_FILE} exports no \`auth\``;
}

/** Whether the file names `local` anywhere but its imports and the nodes `inside` accepts. */
function usedOutside(
  ts: Ts,
  sf: TS.SourceFile,
  local: string,
  inside: (node: TS.Node) => boolean,
): boolean {
  const visit = (node: TS.Node): boolean => {
    if (ts.isImportDeclaration(node)) return false;
    if (ts.isIdentifier(node) && node.text === local && !inside(node)) return true;
    return ts.forEachChild(node, visit) ?? false;
  };
  return visit(sf);
}

/** Whether the file exports a binding named `auth`. */
function exportsAuth(ts: Ts, sf: TS.SourceFile): boolean {
  const exported = (node: TS.Node) =>
    ts.canHaveModifiers(node) &&
    (ts.getModifiers(node) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
  const names = (name: TS.BindingName): string[] =>
    ts.isIdentifier(name)
      ? [name.text]
      : name.elements.flatMap((el) => (ts.isBindingElement(el) ? names(el.name) : []));
  return sf.statements.some((s) => {
    if (ts.isVariableStatement(s) && exported(s)) {
      return s.declarationList.declarations.some((d) => names(d.name).includes("auth"));
    }
    if ((ts.isFunctionDeclaration(s) || ts.isClassDeclaration(s)) && exported(s)) {
      return s.name?.text === "auth";
    }
    return (
      ts.isExportDeclaration(s) &&
      !!s.exportClause &&
      ts.isNamedExports(s.exportClause) &&
      s.exportClause.elements.some((el) => el.name.text === "auth")
    );
  });
}
