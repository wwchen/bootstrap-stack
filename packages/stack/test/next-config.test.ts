import { describe, expect, it } from "vitest";
import { isProductionEnv } from "../src/env/index.ts";
import { withStack } from "../src/next/index.ts";

async function headerMap(config: ReturnType<typeof withStack>) {
  const rules = (await config.headers?.()) ?? [];
  return rules.flatMap((rule) => rule.headers.map((header) => [rule.source, header] as const));
}

describe("withStack", () => {
  it("hides the framework and turns strict mode on", () => {
    const config = withStack({}, { isProduction: false });
    expect(config.poweredByHeader).toBe(false);
    expect(config.reactStrictMode).toBe(true);
  });

  it("sends the security headers everywhere, and the CSP only in production", async () => {
    const dev = (await headerMap(withStack({}, { isProduction: false }))).map(([, h]) => h.key);
    expect(dev).toEqual(
      expect.arrayContaining([
        "X-Content-Type-Options",
        "Referrer-Policy",
        "X-Frame-Options",
        "Permissions-Policy",
        "Strict-Transport-Security",
      ]),
    );
    expect(dev).not.toContain("Content-Security-Policy");

    const prod = await headerMap(withStack({}, { isProduction: true }));
    const csp = prod.find(([, h]) => h.key === "Content-Security-Policy")?.[1].value ?? "";
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("connect-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).not.toContain("unsafe-eval");
  });

  it("lets an app add connect-src origins", async () => {
    const config = withStack(
      {},
      { isProduction: true, cspConnectSrc: ["https://api.example.com"] },
    );
    const csp = (await headerMap(config)).find(([, h]) => h.key === "Content-Security-Policy");
    expect(csp?.[1].value).toContain("connect-src 'self' https://api.example.com;");
  });

  it("keeps the app's own headers, after the stack's", async () => {
    const config = withStack(
      { headers: async () => [{ source: "/x", headers: [{ key: "X-App", value: "1" }] }] },
      { isProduction: true },
    );
    const rules = (await config.headers?.()) ?? [];
    expect(rules[0].source).toBe("/:path*");
    expect(rules.at(-1)).toEqual({ source: "/x", headers: [{ key: "X-App", value: "1" }] });
  });

  it("traces the migrations folder into the health route", () => {
    expect(withStack({}).outputFileTracingIncludes?.["/api/health"]).toContain("./drizzle/**");
  });

  it("keeps the app's other settings and tracing includes", () => {
    const config = withStack({
      reactStrictMode: false,
      outputFileTracingIncludes: { "/api/report": ["./templates/**"] },
    });
    expect(config.reactStrictMode).toBe(false);
    expect(config.outputFileTracingIncludes).toMatchObject({
      "/api/report": ["./templates/**"],
      "/api/health": ["./drizzle/**"],
    });
  });

  it("defaults to the CSP exactly when NODE_ENV is production", () => {
    expect(isProductionEnv({ NODE_ENV: "production" })).toBe(true);
    expect(isProductionEnv({ NODE_ENV: "development" })).toBe(false);
    expect(isProductionEnv({})).toBe(false);
  });
});
