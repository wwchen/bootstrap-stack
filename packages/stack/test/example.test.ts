import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const example = fileURLToPath(new URL("../../../examples/basic/package.json", import.meta.url));

// `examples/basic` is the template rendered, never committed. Without it the workspace has no app, so the app's own tests and the tests that read it would not run.
describe("the example app", () => {
  it("is rendered", () => {
    expect(existsSync(example), "examples/basic is missing: run `pnpm example`").toBe(true);
  });
});
