import type { EnvFragment } from "@wwchen/stack";
import { z } from "zod";

/**
 * Sign-in's variables, an env fragment the app passes to the stack's `defineEnv({ fragments })`.
 */
export const authEnv = {
  name: "authEnv",
  schema: {
    // Signs session cookies and tokens. Better Auth warns on fewer than 32 characters.
    BETTER_AUTH_SECRET: z.string().min(32).default("dev-only-better-auth-secret-change-me"),
    // Sign in with Google. Both or neither (group `google`).
    GOOGLE_CLIENT_ID: z.string().optional(),
    GOOGLE_CLIENT_SECRET: z.string().optional(),
    // Signs in without mail on Preview deployments, when `assume.signInWithoutMail.preview` is `"secret"`. Never set it for Production.
    PREVIEW_SIGN_IN_SECRET: z.string().min(32).optional(),
  },
  productionRequired: ["BETTER_AUTH_SECRET"],
  groups: { google: ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"] },
  // A fixed, test-only value, so a suite is self-sufficient on a clean checkout (CI has no `.env`). It is not a secret and must never be used outside tests.
  testValues: { BETTER_AUTH_SECRET: "test-only-better-auth-secret-not-a-real-secret" },
} as const satisfies EnvFragment;
