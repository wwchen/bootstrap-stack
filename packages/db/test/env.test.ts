import { describe, expect, it } from "vitest";
import { z } from "zod";
import { dbEnv } from "../src/env.ts";

describe("dbEnv", () => {
  it("holds the database variables, with a build placeholder for DATABASE_URL", () => {
    expect(Object.keys(dbEnv.schema).sort()).toEqual([
      "ALLOW_REMOTE_DATABASE",
      "DATABASE_URL",
      "DATABASE_URL_UNPOOLED",
      "ENV_FILE",
      "PRODUCTION_DATABASE_HOST",
    ]);
    expect([...dbEnv.productionRequired]).toEqual(["DATABASE_URL"]);
    expect(dbEnv.buildPlaceholders).toEqual({
      DATABASE_URL: "postgres://unused:unused@127.0.0.1:1/unused",
    });
  });

  // The opt-ins for local tooling that deliberately points at a remote database: the app's own schema holds neither.
  it("parses the two opt-ins for a remote database as optional strings", () => {
    const schema = z.object(dbEnv.schema);
    const base = { DATABASE_URL: "postgres://u:p@host/db" };
    expect(schema.parse(base)).toEqual(base);
    expect(schema.parse({ ...base, ALLOW_REMOTE_DATABASE: "1", ENV_FILE: ".env.neon" })).toEqual({
      ...base,
      ALLOW_REMOTE_DATABASE: "1",
      ENV_FILE: ".env.neon",
    });
  });
});
