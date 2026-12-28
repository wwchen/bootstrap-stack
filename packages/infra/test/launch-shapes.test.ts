import type { StackPackage } from "@wwchen/stack";
import { describe, expect, it } from "vitest";
// By its source: infra depends on no other package of the stack's, not even for its tests.
import notify from "../../notify/src/stack.ts";

describe("the parts of packages that import no stack package", () => {
  // `pnpm typecheck` is what compares the shapes: the annotation does not compile when they differ.
  it("mail's written-out shapes are the stack's", () => {
    const launch: StackPackage["launch"] = notify().launch;
    expect(launch).toBeTypeOf("function");
  });
});
