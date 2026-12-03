// `stack.config.ts`, written when the app has none: the packages it composes, as the template writes them. Copier never writes it on an update (it is the app's own), so the upgrade does.
import type * as TS from "typescript";
import { parse, type Ts } from "../syntax.ts";

export const STACK_CONFIG = "stack.config.ts";
const AUTH_FILE = "src/lib/auth.ts";

const HEADER =
  "// The packages this app composes, for the `stack` CLI: their commands, build steps and doctor checks, and the marked blocks `stack sync-blocks` writes into AGENTS.md, CLAUDE.md, .gitignore and .env.example. Scaffolded once; the app's own from then on.";
/** Each package the config may compose: its import and its entry in `packages`, in the template's order. */
const PACKAGES = {
  infra: { from: "@wwchen/stack-infra/stack", name: "infra", entry: "infra()" },
  notify: { from: "@wwchen/stack-notify/stack", name: "notify", entry: "notify()" },
  auth: {
    from: "@wwchen/stack-auth/stack",
    name: "authCommands",
    entry: `authCommands({ auth: () => import("./${AUTH_FILE}").then((m) => m.auth) })`,
  },
};

/** The config the app needs, or nothing when it has one; with what it composes and what is left to add by hand. */
export function stackConfig(
  ts: Ts,
  read: (path: string) => string | undefined,
  dependsOn: (name: string) => boolean,
): { text?: string; composed: string[]; todos: string[] } {
  if (read(STACK_CONFIG) !== undefined) return { composed: [], todos: [] };
  const todos: string[] = [];
  const composed = [PACKAGES.infra];
  if (dependsOn("@wwchen/stack-notify")) composed.push(PACKAGES.notify);
  if (dependsOn("@wwchen/stack-auth")) {
    const auth = read(AUTH_FILE);
    const loader = `authCommands({ auth: () => import("<the file>").then((m) => m.<its auth object>) })`;
    if (auth === undefined) {
      todos.push(
        `${STACK_CONFIG}: the app depends on @wwchen/stack-auth and has no ${AUTH_FILE}; add ${loader} to its packages, or stack user:create and user:role are missing`,
      );
    } else if (!exportsAuth(ts, parse(ts, AUTH_FILE, auth))) {
      todos.push(
        `${STACK_CONFIG}: ${AUTH_FILE} exports no \`auth\`; add ${loader} to its packages, or stack user:create and user:role are missing`,
      );
    } else {
      composed.push(PACKAGES.auth);
    }
  }

  const imports = [
    { from: "@wwchen/stack", name: "defineStack" },
    ...composed.map(({ from, name }) => ({ from, name })),
  ].sort((a, b) => (a.from < b.from ? -1 : 1));
  const entries = composed.map((p) => p.entry);
  const oneLine = `  packages: [${entries.join(", ")}],`;
  const packages =
    oneLine.length <= 100
      ? [oneLine]
      : ["  packages: [", ...entries.map((e) => `    ${e},`), "  ],"];
  const text = [
    HEADER,
    ...imports.map(({ from, name }) => `import { ${name} } from "${from}";`),
    "",
    "export default defineStack({",
    ...packages,
    "});",
    "",
  ].join("\n");
  return { text, composed: composed.map((p) => p.name), todos };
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
