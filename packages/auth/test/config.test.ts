import { describe, expect, it } from "vitest";
import { DEFAULT_ASSUME } from "../src/assume/config.ts";
import { resolveAuth, SIGN_IN_PAGE } from "../src/config.ts";

describe("resolveAuth", () => {
  it("resolves to the page's own path, no public page and the default assume settings", () => {
    expect(resolveAuth({})).toEqual({
      signInPath: "/sign-in",
      publicPaths: [],
      assume: DEFAULT_ASSUME,
    });
    expect(SIGN_IN_PAGE).toBe("/sign-in");
  });

  it("keeps the public paths, and lays the assume settings over the defaults", () => {
    const { publicPaths, assume } = resolveAuth({
      publicPaths: ["/", "/legal/terms.v2"],
      assume: { impersonate: { production: false }, signInWithoutMail: { preview: true } },
    });
    expect(publicPaths).toEqual(["/", "/legal/terms.v2"]);
    expect(assume).toEqual({
      viewAsUser: { production: true, preview: true, development: true },
      impersonate: { production: false, preview: "act", development: "act" },
      signInWithoutMail: { preview: true, development: true },
    });
  });

  it("lists every problem, one a line", () => {
    expect(() =>
      resolveAuth({
        signInPath: "login",
        publicPaths: ["privacy"],
        assume: { impersonate: { preview: "edit" } } as never,
      }),
    ).toThrow(
      new Error(
        [
          'stack.config.ts: authSettings signInPath "login" is not an address for the sign-in page: write it as /segment or /segment/segment, in letters, digits and - _ ~, with no trailing /.',
          'stack.config.ts: authSettings publicPaths "privacy" is not a page path: write it as / or /segment/segment, in letters, digits and - . _ ~, with no trailing /.',
          'stack.config.ts: authSettings assume.impersonate.preview has an unsupported value: "edit"',
        ].join("\n"),
      ),
    );
  });
});

describe("signInPath", () => {
  it.each(["/login", "/account/sign_in", "/a-b~c", "/sign-in", "/sign-in-here", "/apis"])(
    "takes %s",
    (signInPath) => {
      expect(resolveAuth({ signInPath }).signInPath).toBe(signInPath);
    },
  );

  it.each(["/", "", "login", "/login/", "//login", "/log in", "/login?x=1", "/login.html", "/.."])(
    "refuses %j, which is not an address",
    (signInPath) => {
      expect(() => resolveAuth({ signInPath })).toThrow(
        `stack.config.ts: authSettings signInPath ${JSON.stringify(signInPath)} is not an address for the sign-in page: write it as /segment or /segment/segment, in letters, digits and - _ ~, with no trailing /.`,
      );
    },
  );

  it.each([
    ["/api", "/api"],
    ["/api/login", "/api"],
    ["/_next/login", "/_next"],
    ["/sign-in/now", "/sign-in"],
  ])("refuses %s, under %s", (signInPath, taken) => {
    expect(() => resolveAuth({ signInPath })).toThrow(
      `stack.config.ts: authSettings signInPath ${JSON.stringify(signInPath)} is under ${taken}, which is taken: choose another address.`,
    );
  });
});

describe("publicPaths", () => {
  it("refuses a path the proxy cannot match, one line per path, naming the fix", () => {
    expect(() => resolveAuth({ publicPaths: ["privacy", "/terms/", "/a b", "/ok"] })).toThrow(
      new Error(
        [
          'stack.config.ts: authSettings publicPaths "privacy" is not a page path: write it as / or /segment/segment, in letters, digits and - . _ ~, with no trailing /.',
          'stack.config.ts: authSettings publicPaths "/terms/" is not a page path: write it as / or /segment/segment, in letters, digits and - . _ ~, with no trailing /.',
          'stack.config.ts: authSettings publicPaths "/a b" is not a page path: write it as / or /segment/segment, in letters, digits and - . _ ~, with no trailing /.',
        ].join("\n"),
      ),
    );
  });
});

describe("assume", () => {
  it("refuses signInWithoutMail.production", () => {
    expect(() =>
      resolveAuth({ assume: { signInWithoutMail: { production: true } } as never }),
    ).toThrow(
      "stack.config.ts: authSettings assume.signInWithoutMail.production is not a setting: signing in without mail is never available in production",
    );
  });

  it("refuses an unsupported value, naming it", () => {
    expect(() => resolveAuth({ assume: { impersonate: { preview: "edit" } } as never })).toThrow(
      'stack.config.ts: authSettings assume.impersonate.preview has an unsupported value: "edit"',
    );
  });
});
