import { ConfigError, defineEnv } from "@wwchen/stack/env";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { authEnv } from "../src/env.ts";

const schema = z.object(authEnv.schema);

describe("authEnv", () => {
  it("has a development secret and no Google client by default", () => {
    const env = schema.parse({});
    expect(env.BETTER_AUTH_SECRET).toBe("dev-only-better-auth-secret-change-me");
    expect(env.GOOGLE_CLIENT_ID).toBeUndefined();
    expect(env.GOOGLE_CLIENT_SECRET).toBeUndefined();
  });

  it("puts the two Google variables in one all-or-none group, so one alone fails it", () => {
    expect(authEnv.groups.google).toEqual(["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"]);
    // The schema alone accepts one; the group is what refuses it.
    expect(schema.safeParse({ GOOGLE_CLIENT_ID: "id" }).success).toBe(true);
  });

  it("requires BETTER_AUTH_SECRET in production", () => {
    expect([...authEnv.productionRequired]).toEqual(["BETTER_AUTH_SECRET"]);
  });

  it("refuses a secret under 32 characters", () => {
    expect(schema.safeParse({ BETTER_AUTH_SECRET: "x" }).success).toBe(false);
  });

  it("makes PREVIEW_SIGN_IN_SECRET optional and at least 32 characters", () => {
    expect(schema.parse({}).PREVIEW_SIGN_IN_SECRET).toBeUndefined();
    expect(schema.safeParse({ PREVIEW_SIGN_IN_SECRET: "x".repeat(31) }).success).toBe(false);
    expect(schema.safeParse({ PREVIEW_SIGN_IN_SECRET: "x".repeat(32) }).success).toBe(true);
  });
});

// The fragment as an app composes it: `defineEnv` enforces the group and the production requirement.
describe("authEnv through defineEnv", () => {
  const env = (source: Record<string, string>) => defineEnv({ fragments: [authEnv] }, source);
  const problems = (source: Record<string, string>) => {
    try {
      env(source);
    } catch (error) {
      if (error instanceof ConfigError) return error.problems.map((p) => p.variable);
      throw error;
    }
    return [];
  };

  it("takes both Google variables, or neither", () => {
    expect(env({}).GOOGLE_CLIENT_ID).toBeUndefined();
    const both = env({ GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "secret" });
    expect([both.GOOGLE_CLIENT_ID, both.GOOGLE_CLIENT_SECRET]).toEqual(["id", "secret"]);
  });

  it("refuses one Google variable without the other, naming the missing one", () => {
    expect(problems({ GOOGLE_CLIENT_ID: "id" })).toEqual(["GOOGLE_CLIENT_SECRET"]);
    expect(problems({ GOOGLE_CLIENT_SECRET: "secret" })).toEqual(["GOOGLE_CLIENT_ID"]);
    expect(() => env({ GOOGLE_CLIENT_ID: "id" })).toThrow(/group google/);
  });

  it("requires BETTER_AUTH_SECRET in production, where the development default never counts", () => {
    const production = { NODE_ENV: "production" };
    const merged = (source: Record<string, string>) =>
      defineEnv({ fragments: [authEnv], schema: { NODE_ENV: z.string() } }, source);
    expect(() => merged(production)).toThrow(/BETTER_AUTH_SECRET is required/);
    const secret = "a-production-secret-of-at-least-32-chars";
    expect(merged({ ...production, BETTER_AUTH_SECRET: secret }).BETTER_AUTH_SECRET).toBe(secret);
  });
});

describe("authEnv's test values", () => {
  it("are a test-only secret long enough for the schema", () => {
    const secret = authEnv.testValues.BETTER_AUTH_SECRET;
    expect(secret).toBe("test-only-better-auth-secret-not-a-real-secret");
    expect(secret.length).toBeGreaterThanOrEqual(32);
    expect(schema.parse(authEnv.testValues).BETTER_AUTH_SECRET).toBe(secret);
  });
});
