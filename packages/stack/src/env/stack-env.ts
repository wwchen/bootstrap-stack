import { z } from "zod";
import { defineEnv, type EnvSource } from "./define-env.ts";

const count = (fallback: number) => z.coerce.number().int().positive().default(fallback);

/**
 * The variables every stack app shares. Apps extend it:
 * `defineEnv({ schema: { ...stackEnvSchema, MY_VAR: z.string() }, ... })`.
 * Blank values are treated as absent by `defineEnv`, so no field needs its own preprocessing.
 */
export const stackEnvSchema = {
  // Set by tooling, never by `.env`: next dev/build set it, Vitest sets `test`, Vercel's runtime
  // sets `production`.
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  APP_URL: z.string().default("http://localhost:3000"),
  DATABASE_URL: z.string().min(1),
  DATABASE_URL_UNPOOLED: z.string().optional(),
  // Production's database host, so local tooling can refuse it.
  PRODUCTION_DATABASE_HOST: z.string().optional(),
  // Signs session cookies and tokens. Better Auth warns on fewer than 32 characters.
  BETTER_AUTH_SECRET: z.string().min(32).default("dev-only-better-auth-secret-change-me"),
  // Sign-in mail. Production sends through Resend; elsewhere the link goes to the sink file.
  RESEND_API_KEY: z.string().optional(),
  EMAIL_FROM: z.string().default("App <no-reply@example.invalid>"),
  MAGIC_LINK_SINK_PATH: z.string().default(".magic-links.log"),
  CRON_SECRET: z.string().optional(),
  HEALTH_TOKEN: z.string().optional(),
  // Sign in with Google. Both or neither (group `google`).
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  // 0 on Vercel, which terminates the proxy chain itself.
  TRUSTED_PROXY_HOPS: z.coerce.number().int().nonnegative().default(0),
  AUTH_RATE_LIMIT_PER_HOUR: count(10),
  LOG_LEVEL: z.string().default("info"),
} satisfies z.ZodRawShape;

/** Required (raw, non-blank) when NODE_ENV is production. Spread it to extend. */
export const stackProductionRequired = [
  "APP_URL",
  "DATABASE_URL",
  "BETTER_AUTH_SECRET",
  "RESEND_API_KEY",
  "EMAIL_FROM",
] as const satisfies readonly (keyof typeof stackEnvSchema)[];

/** All-or-none groups. Spread it to extend. */
export const stackGroups = {
  google: ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"],
} as const satisfies Record<string, readonly (keyof typeof stackEnvSchema)[]>;

/**
 * On a Vercel preview the platform's own hostnames are the only addresses the app has, so APP_URL
 * may be derived from them. Deliberately not a default on the schema field: the derived value is
 * placed in the source, so it satisfies the production requirement on a preview and nowhere else.
 *
 * The branch alias comes first, the deployment URL only without one. Deployment Protection's
 * Vercel sign-in is per hostname, so a magic link pointing at the other hostname makes the owner
 * sign in to Vercel again first.
 */
function withDerivedAppUrl(source: EnvSource): EnvSource {
  if (source.VERCEL_ENV !== "preview" || (source.APP_URL ?? "").trim() !== "") return source;
  const host = (source.VERCEL_BRANCH_URL ?? "").trim() || (source.VERCEL_URL ?? "").trim();
  return host === "" ? source : { ...source, APP_URL: `https://${host}` };
}

export type StackEnv = z.infer<z.ZodObject<typeof stackEnvSchema>>;

export function stackEnv(source: EnvSource = process.env): StackEnv {
  return defineEnv(
    { schema: stackEnvSchema, productionRequired: stackProductionRequired, groups: stackGroups },
    withDerivedAppUrl(source),
  );
}
