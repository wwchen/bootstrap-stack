import { describe, expect, it } from "vitest";
import { explicitSslMode } from "../src/db/index.ts";

/** Neon's `sslmode=require`, spelled out as the `verify-full` pg 8 already applies. */
describe("explicitSslMode", () => {
  const neon = (mode: string) =>
    `postgresql://neondb_owner:s3cr%2Ft@ep-x-pooler.c-1.us-east-1.aws.neon.tech/neondb?sslmode=${mode}&channel_binding=require`;

  it("turns require, prefer and verify-ca into verify-full, keeping everything else", () => {
    for (const mode of ["require", "prefer", "verify-ca"]) {
      const url = new URL(explicitSslMode(neon(mode)));
      expect(url.searchParams.get("sslmode")).toBe("verify-full");
      expect(url.searchParams.get("channel_binding")).toBe("require");
      expect(url.username).toBe("neondb_owner");
      expect(url.password).toBe("s3cr%2Ft");
      expect(url.host).toBe("ep-x-pooler.c-1.us-east-1.aws.neon.tech");
      expect(url.pathname).toBe("/neondb");
    }
  });

  it("leaves other modes, no mode, and anything that is not a URL alone", () => {
    for (const unchanged of [
      neon("verify-full"),
      neon("disable"),
      "postgres://localhost:5432/app",
      "not a url",
      "",
    ]) {
      expect(explicitSslMode(unchanged)).toBe(unchanged);
    }
  });

  it("is a URL pg verifies fully and builds a client from without its SSL warning", async () => {
    const pg = (await import("pg")).default;
    const warnings: string[] = [];
    const onWarning = (w: Error) => warnings.push(w.message);
    process.on("warning", onWarning);
    const client = new pg.Client({ connectionString: explicitSslMode(neon("require")) });
    await new Promise((resolve) => setTimeout(resolve, 10));
    process.off("warning", onWarning);
    expect(
      (client as unknown as { connectionParameters: { ssl: unknown } }).connectionParameters.ssl,
    ).toBeTruthy();
    expect(warnings.filter((w) => /SSL modes/.test(w))).toEqual([]);
  });
});
