import type { NextConfig } from "next";
import { isProductionEnv } from "../env/index.ts";

/**
 * `next.config.ts`: `export default withStack({ ...the app's own config }, { tracing })`.
 *
 * Sentry (or any monitor) is initialised at runtime from `instrumentation.ts`, not through a build-time config wrapper, so there is nothing to compose here.
 */

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
];

/**
 * **The Content-Security-Policy, production only.**
 *
 * Turbopack's dev server needs `'unsafe-eval'` and a websocket for HMR that a production policy must not carry, and a half-right CSP breaks the dev loop. So the header is added to production builds only, and a claim about it can only be checked against a production build (`pnpm build && pnpm start`): an e2e suite running against `pnpm dev` never sees it.
 *
 * `process.env.NODE_ENV` is read through `isProductionEnv` rather than an app's validated env because this file is Next's own config: the framework evaluates it before any application module loads, and importing validated config would make a build depend on a boot.
 */
function contentSecurityPolicy(connectSrc: string[]): string {
  return [
    // Nothing loads from anywhere but this origin unless a directive below says so.
    "default-src 'self'",
    /**
     * `'unsafe-inline'`, and the reason is structural rather than lazy: Next's App Router ships the flight payload and its hydration bootstrap as INLINE `<script>` tags, and a policy living in `next.config.ts` is a static header: it cannot carry the per-request nonce those tags would need. With `script-src 'self'` alone the page server-renders and the console fills with "Executing inline script violates...", which means no hydration and dead client components.
     *
     * A nonce-based policy is strictly better: generate one per request in `src/proxy.ts`, pass it on the request headers, and Next stamps its own scripts with it. That moves the CSP out of this file and puts per-request work in the one file that guards every page, so it is a decision for the app rather than a default here.
     *
     * What this still buys: no script from another origin can load, `eval` is refused (no `'unsafe-eval'`), and the directives below close framing, base-tag and form-action redirection. Strictly better than no CSP.
     */
    "script-src 'self' 'unsafe-inline'",
    /**
     * `'unsafe-inline'` here is a correctness requirement, not a convenience. Under `style-src 'self'` a browser keeps a `style="..."` attribute and refuses to apply it, so any component that sets a width or transform inline renders as if the style were absent (a meter drawn at full width is a worse failure than a missing header).
     *
     * `style-src-attr 'unsafe-inline'` with a strict `style-src` would be tighter, and is deliberately not used: where a browser does not support `style-src-attr` it falls back to `style-src`, and the failure mode of guessing wrong is the one above.
     */
    "style-src 'self' 'unsafe-inline'",
    // `data:` is for the favicon and inline icons; remote images are an app decision.
    "img-src 'self' data:",
    // `next/font` downloads fonts AT BUILD TIME and serves them from /_next/static, so the running app never reaches a font CDN and this stays 'self'.
    "font-src 'self'",
    // Same-origin fetches only, plus whatever origins the app lists in `cspConnectSrc`.
    ["connect-src 'self'", ...connectSrc].join(" "),
    "form-action 'self'",
    // Belt to X-Frame-Options' braces, and the directive browsers actually honour now.
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "object-src 'none'",
    // On Vercel every request is https; this closes the gap if one is not.
    "upgrade-insecure-requests",
  ].join("; ");
}

export type WithStackOptions = {
  /** Add the CSP. Defaults to `NODE_ENV === "production"`. */
  isProduction?: boolean;
  /** Extra `connect-src` origins (an API or analytics host the browser calls). */
  cspConnectSrc?: string[];
  /** Files a route reads at run time, by route, merged into `outputFileTracingIncludes`: Vercel bundles only traced files. The generated `src/stack/next.ts` holds the packages' share. */
  tracing?: Record<string, string[]>;
};

/** The app's tracing and the stack's, each route's globs joined without repeats. */
function mergeTracing(
  app: Record<string, string[]> = {},
  stack: Record<string, string[]> = {},
): Record<string, string[]> {
  const merged: Record<string, string[]> = { ...app };
  for (const [route, globs] of Object.entries(stack)) {
    merged[route] = [...new Set([...(merged[route] ?? []), ...globs])];
  }
  return merged;
}

export function withStack(appConfig: NextConfig = {}, opts: WithStackOptions = {}): NextConfig {
  const isProduction = opts.isProduction ?? isProductionEnv();
  const stackHeaders = isProduction
    ? [
        ...securityHeaders,
        {
          key: "Content-Security-Policy",
          value: contentSecurityPolicy(opts.cspConnectSrc ?? []),
        },
      ]
    : securityHeaders;

  return {
    reactStrictMode: true,
    ...appConfig,
    poweredByHeader: false,
    outputFileTracingIncludes: mergeTracing(appConfig.outputFileTracingIncludes, opts.tracing),
    // The stack's headers first, then the app's own.
    async headers() {
      return [
        { source: "/:path*", headers: stackHeaders },
        ...((await appConfig.headers?.()) ?? []),
      ];
    },
  };
}
