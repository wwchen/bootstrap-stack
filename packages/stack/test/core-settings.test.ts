import { describe, expect, it } from "vitest";
import {
  type CoreSettings,
  coreSettings,
  isPolicyHeader,
  ORIGIN_DIRECTIVES,
  POLICY_HEADER,
  resolveCore,
} from "../src/stack/core-settings.ts";

/** The message `resolveCore` refuses these settings with. */
const refusalOf = (settings: unknown) => {
  try {
    resolveCore(settings as CoreSettings);
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error("accepted");
};
const refusal = (allowedOrigins: unknown) => refusalOf({ allowedOrigins });

const KINDS = "the kinds are images, scripts, styles, fonts, frames, media, connect and forms.";

describe("coreSettings", () => {
  it("gives the core its settings, by the name package.json has for it", () => {
    const settings = { allowedOrigins: { images: ["https://images.example.com"] } };
    expect(coreSettings(settings)).toEqual({ package: "@wwchen/stack", settings });
  });
});

describe("resolveCore", () => {
  it("allows no other origin when nothing is set", () => {
    for (const settings of [
      undefined,
      {},
      { allowedOrigins: undefined },
      { allowedOrigins: {} },
      { allowedOrigins: { images: undefined } },
      { allowedOrigins: { images: [] } },
    ]) {
      expect(resolveCore(settings)).toEqual({ allowedOrigins: {} });
    }
  });

  it("keeps each kind's origins once, the kinds in the policy's order", () => {
    const { allowedOrigins } = resolveCore({
      allowedOrigins: {
        connect: ["wss://live.example.com", "https://api.example.com:8443"],
        images: ["https://a.example", "https://b.example", "https://a.example"],
      },
    });
    expect(allowedOrigins).toEqual({
      images: ["https://a.example", "https://b.example"],
      connect: ["wss://live.example.com", "https://api.example.com:8443"],
    });
    expect(Object.keys(allowedOrigins)).toEqual(["images", "connect"]);
  });

  it.each([
    ["images", "https://images.example.com/a.png", "https://images.example.com"],
    ["images", "https://images.example.com/", "https://images.example.com"],
    ["images", "https://Images.Example.com", "https://images.example.com"],
    ["images", "https://images.example.com:443", "https://images.example.com"],
    ["images", "https://user:pw@images.example.com", "https://images.example.com"],
    ["images", "https://images.example.com\n", "https://images.example.com"],
    ["connect", "wss://live.example.com:443", "wss://live.example.com"],
  ])("refuses %s %j and gives its plain form", (kind, entry, plain) => {
    expect(refusal({ [kind]: [entry] })).toBe(
      `stack.config.ts: coreSettings allowedOrigins.${kind} ${JSON.stringify(entry)} is not an origin: write ${JSON.stringify(plain)}.`,
    );
  });

  it.each([
    "https://a.example;script-src",
    "https://a.example script-src",
    "https://*.example.com",
    "https:",
    "data:",
    "blob:",
    "*",
    "'unsafe-eval'",
    "",
    "http://images.example.com",
    "images.example.com",
    "wss://live.example.com",
    "https://[::1]",
    7,
    null,
  ])("refuses %j, saying what an origin is", (entry) => {
    expect(refusal({ images: [entry] })).toBe(
      `stack.config.ts: coreSettings allowedOrigins.images ${JSON.stringify(entry)} is not an origin: write https:// and a host in lower case, with a port only where it is not 443.`,
    );
  });

  it.each([
    ["images", "https://a..example"],
    ["images", "https://."],
    ["images", "https://a.example."],
    ["connect", "https://a..example"],
    ["connect", "https://a.example."],
    ["connect", "wss://."],
    ["connect", "wss://a..example"],
    ["connect", "wss://a.example."],
  ])("refuses a host with an empty label, %s %j", (kind, entry) => {
    const schemes = kind === "connect" ? "https:// or wss://" : "https://";
    expect(refusal({ [kind]: [entry] })).toBe(
      `stack.config.ts: coreSettings allowedOrigins.${kind} ${JSON.stringify(entry)} is not an origin: write ${schemes} and a host in lower case, with a port only where it is not 443.`,
    );
  });

  it("says that a connect origin may be wss:// too", () => {
    expect(refusal({ connect: ["*"] })).toBe(
      'stack.config.ts: coreSettings allowedOrigins.connect "*" is not an origin: write https:// or wss:// and a host in lower case, with a port only where it is not 443.',
    );
  });

  it("refuses a kind it does not know, naming the ones there are", () => {
    for (const kind of ["image", "toString"]) {
      expect(refusal({ [kind]: [] })).toBe(
        `stack.config.ts: coreSettings allowedOrigins.${kind} is not a setting: ${KINDS}`,
      );
    }
  });

  it("refuses a kind that is not a list", () => {
    for (const given of ["https://a.example", null, { 0: "https://a.example" }]) {
      expect(refusal({ images: given })).toBe(
        `stack.config.ts: coreSettings allowedOrigins.images ${JSON.stringify(given)} is not a list of origins.`,
      );
    }
  });

  it("refuses allowedOrigins that is not an object", () => {
    for (const given of [["https://a.example"], "https://a.example", null]) {
      expect(refusal(given)).toBe(
        `stack.config.ts: coreSettings allowedOrigins ${JSON.stringify(given)} is not an object of lists: ${KINDS}`,
      );
    }
  });

  it("refuses a setting it does not know", () => {
    expect(refusalOf({ allowedOrigin: {} })).toBe(
      "stack.config.ts: coreSettings allowedOrigin is not a setting: it takes allowedOrigins.",
    );
  });

  it("refuses settings that are not an object", () => {
    for (const given of [3, null, []]) {
      expect(refusalOf(given)).toBe(
        `stack.config.ts: coreSettings ${JSON.stringify(given)} is not an object: it takes allowedOrigins.`,
      );
    }
  });

  it("gives every problem a line of its own", () => {
    expect(
      refusalOf({
        allowedOrigin: {},
        allowedOrigins: { images: ["*", "https://a.example/"], image: [], fonts: 3 },
      }).split("\n"),
    ).toEqual([
      "stack.config.ts: coreSettings allowedOrigin is not a setting: it takes allowedOrigins.",
      `stack.config.ts: coreSettings allowedOrigins.image is not a setting: ${KINDS}`,
      'stack.config.ts: coreSettings allowedOrigins.images "*" is not an origin: write https:// and a host in lower case, with a port only where it is not 443.',
      'stack.config.ts: coreSettings allowedOrigins.images "https://a.example/" is not an origin: write "https://a.example".',
      "stack.config.ts: coreSettings allowedOrigins.fonts 3 is not a list of origins.",
    ]);
  });
});

describe("the policy", () => {
  it("has a directive for each kind, in order", () => {
    expect(Object.entries(ORIGIN_DIRECTIVES)).toEqual([
      ["images", "img-src"],
      ["scripts", "script-src"],
      ["styles", "style-src"],
      ["fonts", "font-src"],
      ["frames", "frame-src"],
      ["media", "media-src"],
      ["connect", "connect-src"],
      ["forms", "form-action"],
    ]);
  });

  it("is the Content-Security-Policy header alone, in any case", () => {
    expect(POLICY_HEADER).toBe("Content-Security-Policy");
    for (const name of [POLICY_HEADER, "content-security-policy", "CONTENT-SECURITY-POLICY"]) {
      expect(isPolicyHeader(name), name).toBe(true);
    }
    for (const name of ["Content-Security-Policy-Report-Only", "X-Frame-Options", ""]) {
      expect(isPolicyHeader(name), name).toBe(false);
    }
  });
});
