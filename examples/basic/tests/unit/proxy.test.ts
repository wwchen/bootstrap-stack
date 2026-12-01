import { proxyMatcher } from "@wwchen/stack/auth/proxy";
import { describe, expect, it } from "vitest";
import { config } from "@/proxy";

describe("src/proxy.ts", () => {
  // Next reads `config.matcher` statically, so the file writes the literal; this keeps it equal to
  // the stack's.
  it("matches exactly the stack's proxyMatcher", () => {
    expect(config.matcher).toEqual(proxyMatcher);
  });
});
