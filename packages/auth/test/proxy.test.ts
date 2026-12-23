import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { proxyMatcher, sessionProxy } from "../src/proxy.ts";

const ORIGIN = "http://localhost:3000";

/** A session cookie. */
const COOKIE = "better-auth.session_token=abc";

/** The app's Next config, as far as the request's URL follows it. */
type UrlConfig = { basePath?: string; trailingSlash?: boolean };

function request(path: string, cookie?: string, nextConfig?: UrlConfig): NextRequest {
  return new NextRequest(`${ORIGIN}${path}`, { headers: cookie ? { cookie } : {}, nextConfig });
}

/** Where the proxy sends the request, or `null` when it lets it through. */
function redirectedTo(response: Response): string | null {
  const location = response.headers.get("location");
  if (location === null) return null;
  const url = new URL(location);
  return `${url.pathname}${url.search}`;
}

/** The path and query the proxy has Next serve in place of the request's, or `null` when it leaves them. */
function rewrittenTo(response: Response): string | null {
  const rewrite = response.headers.get("x-middleware-rewrite");
  if (rewrite === null) return null;
  const url = new URL(rewrite);
  return `${url.pathname}${url.search}`;
}

describe("sessionProxy", () => {
  const proxy = sessionProxy();

  it("redirects a request with no session cookie to sign-in, keeping where it was going", () => {
    expect(redirectedTo(proxy(request("/dashboard")))).toBe("/sign-in?next=%2Fdashboard");
    expect(redirectedTo(proxy(request("/things?x=1")))).toBe("/sign-in?next=%2Fthings%3Fx%3D1");
  });

  it("lets through a request carrying either Better Auth session cookie", () => {
    for (const name of ["better-auth.session_token", "__Secure-better-auth.session_token"]) {
      const response = proxy(request("/dashboard", `${name}=abc`));
      expect(redirectedTo(response)).toBeNull();
      expect(response.headers.get("x-middleware-next")).toBe("1");
    }
  });

  it("does not take another cookie for a session", () => {
    expect(redirectedTo(proxy(request("/dashboard", "session_token=abc")))).toBe(
      "/sign-in?next=%2Fdashboard",
    );
  });

  it("passes the API and sign-in, which answer for themselves", () => {
    for (const path of ["/api/x", "/api", "/sign-in", "/sign-in?next=%2Fx", "/_next/static/a.js"]) {
      expect(redirectedTo(proxy(request(path))), path).toBeNull();
    }
  });

  it("leaves the sign-in page and what is under it where they are", () => {
    for (const cookie of [undefined, COOKIE]) {
      for (const path of ["/sign-in", "/sign-in/", "/sign-in?next=%2Fx", "/sign-in/help"]) {
        for (const hook of [proxy, sessionProxy({ signInPath: "/sign-in" })]) {
          const response = hook(request(path, cookie));
          expect(redirectedTo(response), path).toBeNull();
          expect(rewrittenTo(response), path).toBeNull();
        }
      }
    }
  });

  it("still guards paths that only start like an excluded one", () => {
    expect(redirectedTo(proxy(request("/apis")))).toBe("/sign-in?next=%2Fapis");
    expect(redirectedTo(proxy(request("/sign-in-help")))).toBe("/sign-in?next=%2Fsign-in-help");
  });

  it("takes a sign-in path and public paths", () => {
    const custom = sessionProxy({ signInPath: "/login", publicPaths: ["/", "/about"] });
    expect(redirectedTo(custom(request("/dashboard")))).toBe("/login?next=%2Fdashboard");
    expect(rewrittenTo(custom(request("/login")))).toBe("/sign-in");
    expect(redirectedTo(custom(request("/")))).toBeNull();
    expect(redirectedTo(custom(request("/about")))).toBeNull();
    expect(redirectedTo(custom(request("/about/team")))).toBeNull();
    expect(redirectedTo(custom(request("/aboutx")))).toBe("/login?next=%2Faboutx");
  });

  describe("with another address", () => {
    const proxy = sessionProxy({ signInPath: "/account", publicPaths: ["/", "/about"] });

    it("serves the page at the address, to anyone, and at nothing under it", () => {
      for (const cookie of [undefined, COOKIE]) {
        expect(rewrittenTo(proxy(request("/account?next=%2Fx", cookie)))).toBe(
          "/sign-in?next=%2Fx",
        );
        expect(rewrittenTo(proxy(request("/account/", cookie)))).toMatch(/^\/sign-in\/?$/);
      }
      expect(redirectedTo(proxy(request("/account/settings")))).toBe(
        "/account?next=%2Faccount%2Fsettings",
      );
      expect(rewrittenTo(proxy(request("/account/settings", COOKIE)))).toBeNull();
    });

    it("sends /sign-in to the address with its query as written", () => {
      for (const cookie of [undefined, COOKIE]) {
        const response = proxy(request("/sign-in?next=%2Fthings%3Fx%3D1&failed=refused", cookie));
        // A 307 keeps the request's method.
        expect(response.status).toBe(307);
        expect(redirectedTo(response)).toBe("/account?next=%2Fthings%3Fx%3D1&failed=refused");
      }
      expect(redirectedTo(proxy(request("/sign-in/")))).toMatch(/^\/account\/?$/);
    });

    it("leaves what is under /sign-in open where it is", () => {
      expect(redirectedTo(proxy(request("/sign-in/help")))).toBeNull();
      expect(rewrittenTo(proxy(request("/sign-in/help")))).toBeNull();
    });

    it("serves the page when the address is a public path too", () => {
      const both = sessionProxy({ signInPath: "/account", publicPaths: ["/account"] });
      expect(rewrittenTo(both(request("/account")))).toBe("/sign-in");
      expect(redirectedTo(both(request("/account/settings")))).toBeNull();
    });

    it("keeps an app's basePath and the request's trailing slash", () => {
      const config = { basePath: "/app", trailingSlash: true };
      expect(rewrittenTo(proxy(request("/app/account/?next=%2Fx", undefined, config)))).toBe(
        "/app/sign-in/?next=%2Fx",
      );
      expect(redirectedTo(proxy(request("/app/sign-in/?next=%2Fx", undefined, config)))).toBe(
        "/app/account/?next=%2Fx",
      );
      expect(redirectedTo(proxy(request("/app/account/settings/", undefined, config)))).toBe(
        "/app/account/?next=%2Faccount%2Fsettings%2F",
      );
    });

    // Next writes the URL of a redirect with the app's `trailingSlash`, which no request's path can show for `/`.
    it("sends / to the address with the app's trailing slash", () => {
      const guarded = sessionProxy({ signInPath: "/account" });
      for (const [trailingSlash, address] of [
        [true, "/account/?next=%2F"],
        [false, "/account?next=%2F"],
      ] as const) {
        const response = guarded(request("/", undefined, { trailingSlash }));
        expect(redirectedTo(response), String(trailingSlash)).toBe(address);
      }
    });
  });
});

describe("proxyMatcher", () => {
  // Next compiles each matcher entry into a regex anchored at both ends.
  const matches = (path: string) => proxyMatcher.some((m) => new RegExp(`^${m}$`).test(path));

  it("matches pages, sign-in's among them", () => {
    for (const path of [
      "/",
      "/dashboard",
      "/things/1",
      "/apis",
      "/sign-in",
      "/sign-in/x",
      "/sign-in-help",
    ]) {
      expect(matches(path), path).toBe(true);
    }
  });

  it("excludes the API, Next's assets and static files", () => {
    for (const path of [
      "/api",
      "/api/auth/get-session",
      "/_next/static/chunk.js",
      "/favicon.ico",
      "/logo.svg",
      "/robots.txt",
      "/site.webmanifest",
    ]) {
      expect(matches(path), path).toBe(false);
    }
  });
});
