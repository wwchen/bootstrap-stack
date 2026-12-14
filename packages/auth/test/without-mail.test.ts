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

  it.each([
    ["a blank production host", "postgres://u:p@ep-prod-123.us-east-2.aws.neon.tech/app", "  "],
    [
      "an unescaped # in the password",
      "postgres://u:p#ss@ep-prod-123.us-east-2.aws.neon.tech/app",
      PRODUCTION_HOST,
    ],
    [
      "a port that is not a number",
      "postgres://u:p@ep-prod-123.us-east-2.aws.neon.tech:notaport/app",
      PRODUCTION_HOST,
    ],
    ["no host, which pg takes from PGHOST", "postgres:///app", PRODUCTION_HOST],
    ["userinfo and no host", "postgres://u:p@/app", PRODUCTION_HOST],
    [
      "a keyword connection string",
      "host=ep-prod-123.us-east-2.aws.neon.tech dbname=app",
      PRODUCTION_HOST,
    ],
    [
      "a production host that is not a host",
      "postgres://u:p@ep-dev-9.us-east-2.aws.neon.tech/app",
      "x",
    ],
    [
      "a production host url that does not parse",
      "postgres://u:p@ep-dev-9.us-east-2.aws.neon.tech/app",
      "postgres://",
    ],
    ["a malformed loopback lookalike", "localhost dbname=app", PRODUCTION_HOST],
    [
      "a loopback url whose query names production's host",
      `postgresql://u:p@localhost/app?host=${PRODUCTION_HOST}`,
      PRODUCTION_HOST,
    ],
    [
      "a dev branch url whose query names another address",
      "postgresql://u:p@ep-dev-9.us-east-2.aws.neon.tech/app?HostAddr=10.0.0.5",
      PRODUCTION_HOST,
    ],
    [
      "production through a production host with a port",
      `postgres://u:p@${PRODUCTION_HOST}/app`,
      `${PRODUCTION_HOST}:5432`,
    ],
    [
      "production through a production host with a trailing dot",
      `postgres://u:p@${PRODUCTION_HOST}/app`,
      `${PRODUCTION_HOST}.`,
    ],
    // pg decodes the URL's host before it connects; URL keeps it encoded.
    [
      "production through a percent-encoded host",
      "postgres://u:p@ep%2Dprod-123.us-east-2.aws.neon.tech/app",
      PRODUCTION_HOST,
    ],
    [
      "production's pooler through a percent-encoded host",
      "postgres://u:p@EP%2Dprod-123-pooler.us-east-2.aws.neon.tech/app",
      PRODUCTION_HOST,
    ],
    [
      "production through a percent-encoded production host",
      `postgres://u:p@${PRODUCTION_HOST}/app`,
      "ep%2Dprod-123.us-east-2.aws.neon.tech",
    ],
    [
      "a host that does not decode",
      "postgres://u:p@ep%E0dev-9.us-east-2.aws.neon.tech/app",
      PRODUCTION_HOST,
    ],
    [
      "a host still encoded after decoding",
      "postgres://u:p@ep%252Ddev-9.us-east-2.aws.neon.tech/app",
      PRODUCTION_HOST,
    ],
  ])("refuses %s", (_name, url, host) => {
    expect(
      withoutMailFor(DEFAULT_ASSUME, { DATABASE_URL: url, PRODUCTION_DATABASE_HOST: host }),
    ).toBe(false);
  });

  it.each([`${PRODUCTION_HOST}:5432`, `${PRODUCTION_HOST}.`, `${PRODUCTION_HOST.toUpperCase()}`])(
    "accepts a production host given as %s",
    (host) => {
      expect(
        withoutMailFor(DEFAULT_ASSUME, {
          DATABASE_URL: "postgres://u:p@ep-dev-9.us-east-2.aws.neon.tech/app",
          PRODUCTION_DATABASE_HOST: host,
        }),
      ).toBe("open");
    },
  );

  it("is open on a percent-encoded loopback host, which pg connects to as localhost", () => {
    expect(withoutMailFor(DEFAULT_ASSUME, { DATABASE_URL: "postgres://u:p@%6Cocalhost/app" })).toBe(
      "open",
    );
  });

  it("accepts a dev branch whose host is percent-encoded", () => {
    expect(
      withoutMailFor(DEFAULT_ASSUME, {
        DATABASE_URL: "postgres://u:p@ep%2Ddev-9.us-east-2.aws.neon.tech/app",
        PRODUCTION_DATABASE_HOST: PRODUCTION_HOST,
      }),
    ).toBe("open");
  });

  it("accepts a production host given as a url", () => {
    expect(
      withoutMailFor(DEFAULT_ASSUME, {
        DATABASE_URL: "postgres://u:p@ep-dev-9.us-east-2.aws.neon.tech/app",
        PRODUCTION_DATABASE_HOST: `postgres://u:p@${PRODUCTION_HOST}/app`,
      }),
    ).toBe("open");
  });

  it.each([" ", "short", "x".repeat(31)])("ignores a preview secret that is %j", (secret) => {
    expect(
      withoutMailFor(DEFAULT_ASSUME, {
        VERCEL_ENV: "preview",
        DATABASE_URL: LOCAL,
        PREVIEW_SIGN_IN_SECRET: secret,
      }),
    ).toBe(false);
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
