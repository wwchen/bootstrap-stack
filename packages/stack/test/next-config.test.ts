import type { NextConfig } from "next";
import { describe, expect, it } from "vitest";
import { isProductionEnv } from "../src/env/index.ts";
import { withStack } from "../src/next/index.ts";
import { type CoreConfig, POLICY_ADVICE } from "../src/stack/core-settings.ts";

/** The policy an app with nothing set is sent. */
const FIXED =
  "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; upgrade-insecure-requests";

async function headerMap(config: ReturnType<typeof withStack>) {
  const rules = (await config.headers?.()) ?? [];
  return rules.flatMap((rule) => rule.headers.map((header) => [rule.source, header] as const));
}

/** The Content-Security-Policy a production build sends with `config`. */
async function policyOf(config?: CoreConfig) {
  const headers = await headerMap(withStack({}, { isProduction: true, config }));
  return headers.find(([, header]) => header.key === "Content-Security-Policy")?.[1].value;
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

  it("sends the fixed policy, byte for byte, when no other origin is listed", async () => {
    for (const config of [undefined, { allowedOrigins: {} }]) {
      expect(await policyOf(config)).toBe(FIXED);
    }
  });

  it("adds each kind's origins after what its directive allows", async () => {
    expect(
      await policyOf({
        allowedOrigins: {
          images: ["https://i.example"],
          scripts: ["https://s.example"],
          styles: ["https://c.example"],
          fonts: ["https://f.example"],
          frames: ["https://p.example"],
          media: ["https://m.example"],
          connect: ["https://a.example", "wss://l.example"],
          forms: ["https://o.example"],
        },
      }),
    ).toBe(
      "default-src 'self'; script-src 'self' 'unsafe-inline' https://s.example; style-src 'self' 'unsafe-inline' https://c.example; img-src 'self' data: https://i.example; font-src 'self' https://f.example; frame-src 'self' https://p.example; media-src 'self' https://m.example; connect-src 'self' https://a.example wss://l.example; form-action 'self' https://o.example; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; upgrade-insecure-requests",
    );
  });

  it.each([true, false])(
    "refuses a policy of the app's own, production %s",
    async (isProduction) => {
      for (const key of ["Content-Security-Policy", "content-security-policy"]) {
        const headers = async () => [
          { source: "/x", headers: [{ key: "X-App", value: "1" }] },
          { source: "/y", headers: [{ key, value: "default-src *" }] },
        ];
        await expect(withStack({ headers }, { isProduction }).headers?.()).rejects.toThrow(
          `next.config.app.ts: headers() for /y: ${POLICY_ADVICE}`,
        );
      }
    },
  );

  it("leaves a malformed rule to Next, which names the problem", async () => {
    const own = () =>
      [
        { source: "/x" },
        { source: "/y", headers: [{ value: "1" }, { key: 2, value: "1" }, null] },
        null,
      ] as unknown as Awaited<ReturnType<NonNullable<NextConfig["headers"]>>>;
    const config = withStack({ headers: async () => own() }, { isProduction: true });
    const rules = (await config.headers?.()) ?? [];
    expect(rules.slice(1)).toEqual(own());
  });

  it("leaves the app its report-only policy and the other security headers", async () => {
    const own = () => [
      {
        source: "/x",
        headers: [{ key: "Content-Security-Policy-Report-Only", value: "default-src *" }],
      },
      { source: "/y", headers: [{ key: "X-Frame-Options", value: "SAMEORIGIN" }] },
    ];
    const config = withStack({ headers: async () => own() }, { isProduction: true });
    const rules = (await config.headers?.()) ?? [];
    expect(rules[0].source).toBe("/:path*");
    expect(rules.slice(1)).toEqual(own());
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

  it("adds no tracing without any, and names no folder itself", () => {
    expect(withStack({}).outputFileTracingIncludes).toEqual({});
    expect(withStack({}, { tracing: {} }).outputFileTracingIncludes).toEqual({});
  });

  it("merges the tracing it is given into the app's own", () => {
    const config = withStack(
      { outputFileTracingIncludes: { "/api/report": ["./templates/**"] } },
      { tracing: { "/api/health": ["./drizzle/**"] } },
    );
    expect(config.outputFileTracingIncludes).toEqual({
      "/api/report": ["./templates/**"],
      "/api/health": ["./drizzle/**"],
    });
  });

  it("adds the stack's globs to the app's own for one route, without repeats", () => {
    const config = withStack(
      { outputFileTracingIncludes: { "/api/health": ["./extra/**", "./drizzle/**"] } },
      { tracing: { "/api/health": ["./drizzle/**", "./more/**"] } },
    );
    expect(config.outputFileTracingIncludes).toEqual({
      "/api/health": ["./extra/**", "./drizzle/**", "./more/**"],
    });
  });

  it("keeps the app's other settings and tracing includes", () => {
    const config = withStack({
      reactStrictMode: false,
      outputFileTracingIncludes: { "/api/report": ["./templates/**"] },
    });
    expect(config.reactStrictMode).toBe(false);
    expect(config.outputFileTracingIncludes).toEqual({ "/api/report": ["./templates/**"] });
  });

  it("defaults to the CSP exactly when NODE_ENV is production", () => {
    expect(isProductionEnv({ NODE_ENV: "production" })).toBe(true);
    expect(isProductionEnv({ NODE_ENV: "development" })).toBe(false);
    expect(isProductionEnv({})).toBe(false);
  });
});
