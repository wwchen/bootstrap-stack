import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const examples = fileURLToPath(new URL("../../../examples/", import.meta.url));

/** The stack packages an example's package.json lists, sorted. */
function stackPackages(name: string): string[] {
  const pkg = JSON.parse(readFileSync(`${examples}${name}/package.json`, "utf8"));
  return Object.keys({ ...pkg.dependencies, ...pkg.devDependencies })
    .filter((dep) => dep === "@wwchen/stack" || dep.startsWith("@wwchen/stack-"))
    .sort();
}

// The examples are the template rendered, never committed: `examples/basic` with every package, `examples/minimal` with the core, infra and fe alone. Without them the workspace has no app, so the apps' own tests and the tests that read them would not run.
describe("the example apps", () => {
  for (const name of ["basic", "minimal"]) {
    it(`${name} is rendered`, () => {
      expect(
        existsSync(`${examples}${name}/package.json`),
        `examples/${name} is missing: run \`pnpm example\``,
      ).toBe(true);
    });
  }

  it("basic lists every stack package an app composes", () => {
    expect(stackPackages("basic")).toEqual([
      "@wwchen/stack",
      "@wwchen/stack-auth",
      "@wwchen/stack-connections",
      "@wwchen/stack-db",
      "@wwchen/stack-fe",
      "@wwchen/stack-infra",
      "@wwchen/stack-notify",
    ]);
  });

  it("minimal lists the core, infra and fe, and no other stack package", () => {
    expect(stackPackages("minimal")).toEqual([
      "@wwchen/stack",
      "@wwchen/stack-fe",
      "@wwchen/stack-infra",
    ]);
  });
});
