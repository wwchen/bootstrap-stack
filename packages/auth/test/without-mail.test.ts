import { describe, expect, it } from "vitest";
import { DEFAULT_ASSUME, resolveAssume } from "../src/assume/config.ts";
import { withoutMailFor } from "../src/assume/without-mail.ts";

const LOCAL = "postgres://u:p@localhost:5432/app";
const PRODUCTION_HOST = "ep-prod-123.us-east-2.aws.neon.tech";
const ON = resolveAssume({ signInWithoutMail: { preview: true, development: true } });

describe("withoutMailFor", () => {
  it("is never on in production", () => {
    expect(
      withoutMailFor(ON, {
        VERCEL_ENV: "production",
        DATABASE_URL: LOCAL,
        PREVIEW_SIGN_IN_SECRET: "x".repeat(32),
      }),
    ).toBe(false);
    expect(withoutMailFor(ON, { NODE_ENV: "production", DATABASE_URL: LOCAL })).toBe(false);
  });

  it("uses the secret in preview only when one is set", () => {
    const database = {
      DATABASE_URL: "postgres://u:p@ep-dev-9.us-east-2.aws.neon.tech/app",
      PRODUCTION_DATABASE_HOST: PRODUCTION_HOST,
    };
    const preview = { VERCEL_ENV: "preview", ...database };
    expect(
      withoutMailFor(DEFAULT_ASSUME, { ...preview, PREVIEW_SIGN_IN_SECRET: "x".repeat(32) }),
    ).toBe("secret");
    expect(withoutMailFor(DEFAULT_ASSUME, preview)).toBe(false);
  });

  it("is open in preview when the settings say true", () => {
    expect(withoutMailFor(ON, { VERCEL_ENV: "preview", DATABASE_URL: LOCAL })).toBe("open");
  });

  it("is off when the settings turn it off", () => {
    const off = resolveAssume({ signInWithoutMail: { preview: false, development: false } });
    expect(
      withoutMailFor(off, {
        VERCEL_ENV: "preview",
        DATABASE_URL: LOCAL,
        PREVIEW_SIGN_IN_SECRET: "x".repeat(32),
      }),
    ).toBe(false);
    expect(withoutMailFor(off, { DATABASE_URL: LOCAL })).toBe(false);
  });

  it("is open in development on a loopback database", () => {
    expect(withoutMailFor(DEFAULT_ASSUME, { DATABASE_URL: LOCAL })).toBe("open");
  });

  it("refuses on production's database from development", () => {
    expect(
      withoutMailFor(DEFAULT_ASSUME, {
        DATABASE_URL: `postgres://u:p@ep-prod-123-pooler.us-east-2.aws.neon.tech/app`,
        PRODUCTION_DATABASE_HOST: PRODUCTION_HOST,
        ALLOW_REMOTE_DATABASE: "1",
      }),
    ).toBe(false);
  });

  it("refuses a remote database it cannot tell from production's", () => {
    expect(
      withoutMailFor(DEFAULT_ASSUME, {
        DATABASE_URL: "postgres://u:p@ep-dev-9.us-east-2.aws.neon.tech/app",
        ALLOW_REMOTE_DATABASE: "1",
      }),
    ).toBe(false);
    expect(
      withoutMailFor(DEFAULT_ASSUME, {
        DATABASE_URL: "postgres://u:p@ep-dev-9.us-east-2.aws.neon.tech/app",
        PRODUCTION_DATABASE_HOST: "",
      }),
    ).toBe(false);
  });

  it("refuses with no database url", () => {
    expect(withoutMailFor(DEFAULT_ASSUME, { PRODUCTION_DATABASE_HOST: PRODUCTION_HOST })).toBe(
      false,
    );
  });

  it("allows a known dev branch", () => {
    expect(
      withoutMailFor(DEFAULT_ASSUME, {
        DATABASE_URL: "postgres://u:p@ep-dev-9.us-east-2.aws.neon.tech/app",
        PRODUCTION_DATABASE_HOST: PRODUCTION_HOST,
        ALLOW_REMOTE_DATABASE: "1",
      }),
    ).toBe("open");
  });
});
