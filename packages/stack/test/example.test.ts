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

  // Sign-in's `stack sync` writes the resolved `assume` settings, which the template's `src/lib/auth.ts` imports; the template's layout places sign-in's banner and picker.
  it("basic has its resolved assume settings, and its layout places the banner above the header and the picker in it", () => {
    expect(existsSync(`${examples}basic/src/lib/assume.ts`), "run `pnpm example`").toBe(true);
    expect(readFileSync(`${examples}basic/src/lib/auth.ts`, "utf8")).toContain(
      'import { assume } from "./assume.ts";',
    );
    const layout = readFileSync(`${examples}basic/src/app/(app)/layout.tsx`, "utf8");
    const banner = layout.indexOf("<AssumeBanner />");
    const header = layout.indexOf("<header");
    const picker = layout.indexOf("<AssumePicker />");
    expect(banner).toBeGreaterThan(-1);
    expect(banner).toBeLessThan(header);
    expect(picker).toBeGreaterThan(header);
    expect(picker).toBeLessThan(layout.indexOf("</header>"));
    expect(readFileSync(`${examples}basic/src/app/(auth)/sign-in/page.tsx`, "utf8")).toContain(
      "<SignInWithoutMail next={next} />",
    );
  });

  // `examples/basic` opens sign-up, so CI typechecks, builds and tests a sign-in page and an auth object with sign-up open.
  it("basic opens sign-up", () => {
    expect(readFileSync(`${examples}basic/src/lib/auth.ts`, "utf8")).toContain(
      "signUp: { open: true }",
    );
  });

  it("minimal, without sign-in, has none of sign-in's files", () => {
    expect(existsSync(`${examples}minimal/src/lib/assume.ts`)).toBe(false);
  });
});
