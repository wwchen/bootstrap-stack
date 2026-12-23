import type { NextConfig } from "next";
import { isProductionEnv } from "../env/index.ts";
import {
  type CoreConfig,
  isPolicyHeader,
  ORIGIN_DIRECTIVES,
  POLICY_ADVICE,
  POLICY_HEADER,
} from "../stack/core-settings.ts";

/**
 * `next.config.ts`: `export default withStack({ ...the app's own config }, { config, tracing })`.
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
function contentSecurityPolicy({ allowedOrigins }: CoreConfig): string {
  /** One kind's directive: what it always allows, then the origins the app lists. */
  const directive = (kind: keyof typeof ORIGIN_DIRECTIVES, ...always: string[]) =>
    [ORIGIN_DIRECTIVES[kind], ...always, ...(allowedOrigins[kind] ?? [])].join(" ");
  /** A directive the policy has only for an app that lists an origin: without it, `default-src` decides. */
  const listed = (kind: keyof typeof ORIGIN_DIRECTIVES) =>
    allowedOrigins[kind]?.length ? [directive(kind, "'self'")] : [];

  return [
    // Nothing loads from anywhere but this origin unless a directive below says so.
    "default-src 'self'",
    /**
     * `'unsafe-inline'`, and the reason is structural rather than lazy: Next's App Router ships the flight payload and its hydration bootstrap as INLINE `<script>` tags, and a policy living in `next.config.ts` is a static header: it cannot carry the per-request nonce those tags would need. With `script-src 'self'` alone the page server-renders and the console fills with "Executing inline script violates...", which means no hydration and dead client components.
     *
     * A nonce-based policy is strictly better: one generated per request in `src/proxy.ts` and passed on the request headers, which Next stamps its own scripts with. A stricter policy like that is added here, upstream: an app cannot replace this one.
     *
     * What this still buys: no script from an origin the app has not listed can load, `eval` is refused (no `'unsafe-eval'`), and the directives below close framing, base-tag and form-action redirection. Strictly better than no CSP.
     */
    directive("scripts", "'self'", "'unsafe-inline'"),
    /**
     * `'unsafe-inline'` here is a correctness requirement, not a convenience. Under `style-src 'self'` a browser keeps a `style="..."` attribute and refuses to apply it, so any component that sets a width or transform inline renders as if the style were absent (a meter drawn at full width is a worse failure than a missing header).
     *
     * `style-src-attr 'unsafe-inline'` with a strict `style-src` would be tighter, and is deliberately not used: where a browser does not support `style-src-attr` it falls back to `style-src`, and the failure mode of guessing wrong is the one above.
     */
    directive("styles", "'self'", "'unsafe-inline'"),
    // `data:` is for the favicon and inline icons.
    directive("images", "'self'", "data:"),
    // `next/font` downloads fonts AT BUILD TIME and serves them from /_next/static, so an app that uses it lists no font CDN in `allowedOrigins.fonts`.
    directive("fonts", "'self'"),
    ...listed("frames"),
    ...listed("media"),
    directive("connect", "'self'"),
    directive("forms", "'self'"),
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
  /** The core's settings from `stack.config.ts`, which the generated `src/stack/settings.ts` holds: the other origins the CSP allows. */
  config?: CoreConfig;
  /** Files a route reads at run time, by route, merged into `outputFileTracingIncludes`: Vercel bundles only traced files. The generated `src/stack/next.ts` holds the packages' share. */
  tracing?: Record<string, string[]>;
};

/** The app's own header rules. Throws on one that sets the policy, in development too, where the stack sends none: the app's would replace the stack's in production. A malformed rule or header passes as it is: Next checks the rules afterwards and names what is wrong. */
async function appHeaders(appConfig: NextConfig) {
  const rules = (await appConfig.headers?.()) ?? [];
  for (const rule of rules) {
    const headers = Array.isArray(rule?.headers) ? rule.headers : [];
    if (headers.some((header) => typeof header?.key === "string" && isPolicyHeader(header.key))) {
      throw new Error(`next.config.app.ts: headers() for ${rule.source}: ${POLICY_ADVICE}`);
    }
  }
  return rules;
}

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
          key: POLICY_HEADER,
          value: contentSecurityPolicy(opts.config ?? { allowedOrigins: {} }),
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
      return [{ source: "/:path*", headers: stackHeaders }, ...(await appHeaders(appConfig))];
    },
  };
}
