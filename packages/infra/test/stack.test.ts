import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import infra from "../src/stack.ts";

const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
  name: string;
};

describe("infra's default export", () => {
  it("is a factory that takes no settings, and builds the package named as its package.json", () => {
    expect(infra).toBeTypeOf("function");
    expect(infra.length).toBe(0);
    expect(infra().name).toBe(pkg.name);
  });
});
