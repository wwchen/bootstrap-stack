import { describe, expect, expectTypeOf, it } from "vitest";
import {
  type Check,
  CORE_PACKAGE,
  type Export,
  FILES_RECORD,
  GENERATED,
  type OwnedFile,
  type PackageSettings,
  type StackFactory,
  type StackPackage,
} from "../src/stack/contracts.ts";

describe("contract types", () => {
  it("a factory for a package with settings is called with undefined", () => {
    const factory: StackFactory<{ n: number }> = (settings) => ({ name: `p${settings?.n ?? 0}` });
    expect(factory(undefined).name).toBe("p0");
    expectTypeOf(factory).parameter(0).toEqualTypeOf<{ n: number } | undefined>();
  });

  it("a package carries checks, owned files and runtime pieces", () => {
    const check: Check = { name: "c", run: async () => {} };
    const file: OwnedFile = { path: "a/b.ts", source: new URL("file:///x") };
    const env: Export = { from: "@wwchen/stack-db/env", name: "dbEnv" };
    const pkg: StackPackage = {
      name: "p",
      checks: [check],
      files: [file],
      runtime: { env, health: env, tracing: { "/api/x": ["a.sql"] } },
    };
    expect(pkg.runtime?.env?.name).toBe("dbEnv");
    const settings: PackageSettings<{ a: 1 }> = { package: "p", settings: { a: 1 } };
    expect(settings.package).toBe("p");
  });

  it("rejects a runtime.env that is a string", () => {
    // @ts-expect-error runtime.env is an Export, not a string
    const bad: StackPackage = { name: "p", runtime: { env: "dbEnv" } };
    expect(bad.name).toBe("p");
  });
});

describe("constants", () => {
  it("names the core, the files record and the generated modules", () => {
    expect(CORE_PACKAGE).toBe("@wwchen/stack");
    expect(FILES_RECORD).toBe("stack.files.json");
    expect(GENERATED).toEqual({
      env: "src/stack/env.ts",
      health: "src/stack/health.ts",
      next: "src/stack/next.ts",
    });
  });
});
