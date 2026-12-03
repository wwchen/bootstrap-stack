import { describe, expect, it } from "vitest";
import * as betterAuth from "../src/auth/better-auth/index.ts";
import * as auth from "../src/auth/index.ts";
import * as proxy from "../src/auth/proxy.ts";
import * as mail from "../src/mail/index.ts";

describe("@wwchen/stack/mail", () => {
  it("@wwchen/stack/mail still exports what it did", () => {
    expect(Object.keys(mail)).toEqual(
      expect.arrayContaining([
        "createMailer",
        "mailerFromEnv",
        "countSinkLines",
        "waitForMagicLink",
      ]),
    );
  });
});

describe("@wwchen/stack/auth", () => {
  it.each([
    ["@wwchen/stack/auth", auth, ["createAuth", "clientIp", "rateLimit", "safeNext"]],
    [
      "@wwchen/stack/auth/better-auth",
      betterAuth,
      [
        "betterAuthProvider",
        "authTables",
        "DuplicateUserError",
        "LastAdminError",
        "normaliseEmail",
        "UserNotFoundError",
      ],
    ],
    ["@wwchen/stack/auth/proxy", proxy, ["proxyMatcher", "sessionProxy"]],
  ])("%s still exports what it did", (_entry, mod, names) => {
    expect(Object.keys(mod)).toEqual(expect.arrayContaining(names));
  });

  it("each entry is the one in @wwchen/stack-auth", async () => {
    const same = async (moved: Promise<object>, old: object) => {
      const real = await moved;
      for (const [name, value] of Object.entries(old)) expect(real).toHaveProperty(name, value);
    };
    await same(import("@wwchen/stack-auth"), auth);
    await same(import("@wwchen/stack-auth/better-auth"), betterAuth);
    await same(import("@wwchen/stack-auth/proxy"), proxy);
  });
});
