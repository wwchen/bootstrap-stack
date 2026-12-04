import { describe, expect, it } from "vitest";
import { dbEnv } from "../src/env.ts";

describe("dbEnv", () => {
  it("holds the database variables, with a build placeholder for DATABASE_URL", () => {
    expect(Object.keys(dbEnv.schema).sort()).toEqual([
      "DATABASE_URL",
      "DATABASE_URL_UNPOOLED",
      "PRODUCTION_DATABASE_HOST",
    ]);
    expect([...dbEnv.productionRequired]).toEqual(["DATABASE_URL"]);
    expect(dbEnv.buildPlaceholders).toEqual({
      DATABASE_URL: "postgres://unused:unused@127.0.0.1:1/unused",
    });
  });
});
