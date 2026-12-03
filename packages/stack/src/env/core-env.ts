import { z } from "zod";
import type { EnvFragment } from "../stack/contracts.ts";
import type { EnvSource } from "./define-env.ts";

const schema = {
  // Set by tooling, never by `.env`: next dev/build set it, Vitest sets `test`, Vercel's runtime sets `production`.
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  APP_URL: z.string().default("http://localhost:3000"),
  CRON_SECRET: z.string().optional(),
  HEALTH_TOKEN: z.string().optional(),
  // For `clientIp`: 0 on Vercel, which terminates the proxy chain itself.
  TRUSTED_PROXY_HOPS: z.coerce.number().int().nonnegative().default(0),
  LOG_LEVEL: z.string().default("info"),
} satisfies z.ZodRawShape;

/**
 * The variables every stack app shares, the first of the app's fragments: `defineEnv({ fragments: [coreEnv, dbEnv, …], schema: { MY_VAR: z.string() } })`. Blank values are treated as absent by `defineEnv`, so no field needs its own preprocessing.
 */
export const coreEnv = {
  name: "coreEnv",
  schema,
  productionRequired: ["APP_URL"],
} satisfies EnvFragment<typeof schema>;

/** Whether this is a production run. For the build-time config, which loads before any env schema. */
export function isProductionEnv(source: EnvSource = process.env): boolean {
  return source.NODE_ENV === "production";
}
