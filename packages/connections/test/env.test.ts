import { ConfigError, coreEnv, defineEnv, type EnvSource } from "@wwchen/stack/env";
import { describe, expect, it } from "vitest";
import { connectionsEnv } from "../src/env.ts";

const appEnv = (source: EnvSource) => defineEnv({ fragments: [coreEnv, connectionsEnv] }, source);

describe("connectionsEnv", () => {
  it("holds TOKEN_ENCRYPTION_KEY", () => {
    expect(Object.keys(connectionsEnv.schema)).toEqual(["TOKEN_ENCRYPTION_KEY"]);
  });

  it("accepts a 32-byte base64 TOKEN_ENCRYPTION_KEY and names any other", () => {
    const key = Buffer.alloc(32, 1).toString("base64");
    expect(appEnv({ TOKEN_ENCRYPTION_KEY: key }).TOKEN_ENCRYPTION_KEY).toBe(key);
    expect(appEnv({}).TOKEN_ENCRYPTION_KEY).toBeUndefined();
    const short = Buffer.alloc(16, 1).toString("base64");
    let thrown: unknown;
    try {
      appEnv({ TOKEN_ENCRYPTION_KEY: short });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(ConfigError);
    expect((thrown as ConfigError).problems.map((p) => p.variable)).toEqual([
      "TOKEN_ENCRYPTION_KEY",
    ]);
  });
});
