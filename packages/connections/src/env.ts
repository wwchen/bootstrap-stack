// Loaded by the app's `env.ts`, so it imports nothing but zod: never the connections module itself.
import { z } from "zod";

/** Connected accounts' variables, an env fragment for `defineEnv({ fragments })`. */
export const connectionsEnv = {
  name: "connectionsEnv",
  schema: {
    // Encrypts connected-account tokens (`@wwchen/stack-connections`): 32 bytes, base64 (`openssl rand -base64 32`). Keep it forever: a new key makes every stored token unreadable.
    TOKEN_ENCRYPTION_KEY: z
      .string()
      .refine((v) => Buffer.from(v, "base64").length === 32, {
        message: "must be 32 bytes, base64-encoded (openssl rand -base64 32)",
      })
      .optional(),
  },
} as const;
