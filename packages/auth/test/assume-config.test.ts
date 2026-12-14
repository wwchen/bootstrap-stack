import { describe, expect, it } from "vitest";
import { DEFAULT_ASSUME, environmentOf, resolveAssume } from "../src/assume/config.ts";

describe("resolveAssume", () => {
  it("resolves nothing to the defaults", () => {
    expect(resolveAssume()).toEqual(DEFAULT_ASSUME);
  });

  it("has the documented defaults", () => {
    expect(DEFAULT_ASSUME).toEqual({
      viewAsUser: { production: true, preview: true, development: true },
      impersonate: { production: "see", preview: "act", development: "act" },
      signInWithoutMail: { preview: "secret", development: true },
    });
  });

  it("fills each environment it is not given", () => {
    expect(resolveAssume({ impersonate: { production: false } }).impersonate).toEqual({
      production: false,
      preview: "act",
      development: "act",
    });
  });

  it("refuses signInWithoutMail in production", () => {
    expect(() => resolveAssume({ signInWithoutMail: { production: true } } as never)).toThrow(
      /production/,
    );
  });

  it("refuses an unknown key", () => {
    expect(() => resolveAssume({ viewAsAdmin: {} } as never)).toThrow(/viewAsAdmin/);
    expect(() => resolveAssume({ impersonate: { staging: "see" } } as never)).toThrow(/staging/);
  });

  it("refuses a key that only an object's prototype has", () => {
    expect(() => resolveAssume({ toString: {} } as never)).toThrow(
      /assume\.toString is not a setting/,
    );
    expect(() => resolveAssume({ constructor: {} } as never)).toThrow(/assume\.constructor/);
  });

  it("refuses a wrong value, naming the key", () => {
    expect(() => resolveAssume({ impersonate: { preview: "write" } } as never)).toThrow(
      /impersonate\.preview/,
    );
    expect(() => resolveAssume({ viewAsUser: { preview: "yes" } } as never)).toThrow(
      /viewAsUser\.preview/,
    );
    expect(() => resolveAssume({ signInWithoutMail: { preview: "always" } } as never)).toThrow(
      /signInWithoutMail\.preview/,
    );
    expect(() => resolveAssume({ signInWithoutMail: { development: "secret" } } as never)).toThrow(
      /signInWithoutMail\.development/,
    );
  });
});

describe("environmentOf", () => {
  it.each([
    [{ VERCEL_ENV: "production" }, "production"],
    [{ VERCEL_ENV: "preview", NODE_ENV: "production" }, "preview"],
    [{ NODE_ENV: "production" }, "production"],
    [{ NODE_ENV: "development" }, "development"],
    [{ VERCEL_ENV: "development", NODE_ENV: "development" }, "development"],
    [{}, "development"],
    [{ VERCEL_ENV: "", NODE_ENV: "production" }, "production"],
    [{ VERCEL_ENV: "Production" }, "production"],
    [{ VERCEL_ENV: " production" }, "production"],
    [{ VERCEL_ENV: " Preview " }, "preview"],
    [{ VERCEL_ENV: "staging" }, "production"],
    [{ NODE_ENV: " production " }, "production"],
  ])("%j is %s", (source, expected) => {
    expect(environmentOf(source)).toBe(expected);
  });
});
