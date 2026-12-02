import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { proxyMatcher, sessionProxy } from "../src/auth/proxy.ts";

const ORIGIN = "http://localhost:3000";

function request(path: string, cookie?: string): NextRequest {
  return new NextRequest(`${ORIGIN}${path}`, cookie ? { headers: { cookie } } : undefined);
}

/** Where the proxy sends the request, or `null` when it lets it through. */
function redirectedTo(response: Response): string | null {
  const location = response.headers.get("location");
  if (location === null) return null;
  const url = new URL(location);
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

  it("still guards paths that only start like an excluded one", () => {
    expect(redirectedTo(proxy(request("/apis")))).toBe("/sign-in?next=%2Fapis");
    expect(redirectedTo(proxy(request("/sign-in-help")))).toBe("/sign-in?next=%2Fsign-in-help");
  });

  it("takes a sign-in path and public paths", () => {
    const custom = sessionProxy({ signInPath: "/login", publicPaths: ["/", "/about"] });
    expect(redirectedTo(custom(request("/dashboard")))).toBe("/login?next=%2Fdashboard");
    expect(redirectedTo(custom(request("/login")))).toBeNull();
    expect(redirectedTo(custom(request("/")))).toBeNull();
    expect(redirectedTo(custom(request("/about")))).toBeNull();
    expect(redirectedTo(custom(request("/about/team")))).toBeNull();
    expect(redirectedTo(custom(request("/aboutx")))).toBe("/login?next=%2Faboutx");
  });
});

describe("proxyMatcher", () => {
  // Next compiles each matcher entry into a regex anchored at both ends.
  const matches = (path: string) => proxyMatcher.some((m) => new RegExp(`^${m}$`).test(path));

  it("matches pages", () => {
    for (const path of ["/", "/dashboard", "/things/1", "/apis", "/sign-in-help"]) {
      expect(matches(path), path).toBe(true);
    }
  });

  it("excludes the API, sign-in, Next's assets and static files", () => {
    for (const path of [
      "/api",
      "/api/auth/get-session",
      "/sign-in",
      "/sign-in/x",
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
