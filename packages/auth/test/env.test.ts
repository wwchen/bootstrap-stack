import { describe, expect, it } from "vitest";
import { z } from "zod";
import { authEnv, authTestEnv } from "../src/env.ts";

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
});

describe("authTestEnv", () => {
  it("is a test-only secret long enough for the schema", () => {
    expect(authTestEnv.BETTER_AUTH_SECRET).toContain("test-only");
    expect(authTestEnv.BETTER_AUTH_SECRET.length).toBeGreaterThanOrEqual(32);
    expect(schema.parse(authTestEnv).BETTER_AUTH_SECRET).toBe(authTestEnv.BETTER_AUTH_SECRET);
  });
});
