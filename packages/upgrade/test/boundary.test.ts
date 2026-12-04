import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("../", import.meta.url));
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as Record<
  string,
  Record<string, string> | undefined
>;
const SECTIONS = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"];

// The upgrade runs with `pnpm dlx` before the app's packages are what it expects, so it carries what it needs and reads the stack only from the app's node_modules.
describe("@wwchen/stack-upgrade's boundary", () => {
  it("declares no @wwchen/stack-* package", () => {
    for (const section of SECTIONS) {
      const names = Object.keys(pkg[section] ?? {});
      expect(
        names.filter((name) => name.startsWith("@wwchen/")),
        section,
      ).toEqual([]);
    }
  });

  it("carries typescript as a dependency of its own", () => {
    expect(pkg.dependencies?.typescript).toBeDefined();
  });

  it("imports no @wwchen/ module", () => {
    const src = join(root, "src");
    for (const entry of readdirSync(src, { recursive: true, encoding: "utf8" })) {
      if (!entry.endsWith(".ts")) continue;
      const sf = ts.createSourceFile(
        entry,
        readFileSync(join(src, entry), "utf8"),
        ts.ScriptTarget.Latest,
      );
      const modules: string[] = [];
      const visit = (node: ts.Node): void => {
        if (
          (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
          node.moduleSpecifier
        ) {
          modules.push((node.moduleSpecifier as ts.StringLiteral).text);
        } else if (
          ts.isCallExpression(node) &&
          node.expression.kind === ts.SyntaxKind.ImportKeyword
        ) {
          modules.push(node.arguments[0]?.getText(sf) ?? "");
        }
        ts.forEachChild(node, visit);
      };
      visit(sf);
      expect(
        modules.filter((m) => /^["'`]?@wwchen\//.test(m)),
        entry,
      ).toEqual([]);
    }
  });

  it("runs as stack-upgrade from its build", () => {
    expect(pkg.bin).toEqual({ "stack-upgrade": "dist/index.js" });
  });
});
