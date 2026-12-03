import { z } from "zod";

/**
 * Sign-in's variables, an env fragment the app passes to the stack's `defineEnv({ fragments })`. Its shape is the stack's `EnvFragment`, written out here because this package does not depend on the stack.
 */
export const authEnv = {
  schema: {
    // Signs session cookies and tokens. Better Auth warns on fewer than 32 characters.
    BETTER_AUTH_SECRET: z.string().min(32).default("dev-only-better-auth-secret-change-me"),
    // Sign in with Google. Both or neither (group `google`).
    GOOGLE_CLIENT_ID: z.string().optional(),
    GOOGLE_CLIENT_SECRET: z.string().optional(),
  },
  productionRequired: ["BETTER_AUTH_SECRET"],
  groups: { google: ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"] },
} as const;

/**
 * The test environment's auth variables, for the app's Vitest `test.env`: a fixed, test-only value so the suite is self-sufficient on a clean checkout (CI has no `.env`). It is not a secret and must never be used outside tests.
 */
export const authTestEnv = {
  BETTER_AUTH_SECRET: "test-only-better-auth-secret-not-a-real-secret",
};
