import { encryptToken, parseEncryptionKey } from "@wwchen/stack-connections";
import { describe, expect, it, vi } from "vitest";

vi.mock("@wwchen/stack-connections", async () => ({
  ...(await vi.importActual<typeof import("@wwchen/stack-connections")>(
    "@wwchen/stack-connections",
  )),
}));

describe("a stored token", () => {
  it("is never the token itself", () => {
    const key = parseEncryptionKey(Buffer.alloc(32, 1).toString("base64"));
    expect(encryptToken("secret", key)).not.toContain("secret");
  });
});
