import { describe, expect, it } from "vitest";
import { z } from "zod";
import { notifyEnv } from "../src/index.ts";

describe("notifyEnv", () => {
  it("defaults the sender and the sink, and leaves the Resend key unset", () => {
    const env = z.object(notifyEnv.schema).parse({});
    expect(env.EMAIL_FROM).toBe("App <no-reply@example.invalid>");
    expect(env.MAGIC_LINK_SINK_PATH).toBe(".magic-links.log");
    expect(env.RESEND_API_KEY).toBeUndefined();
  });

  it("requires the Resend key and the sender in production", () => {
    expect([...notifyEnv.productionRequired]).toEqual(["RESEND_API_KEY", "EMAIL_FROM"]);
  });
});
