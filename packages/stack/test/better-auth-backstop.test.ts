import { count } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { AuthProvider } from "../src/auth/types.ts";
import { type AuthHarness, BASE_URL, fixtureTables, startAuth } from "./helpers/auth.ts";
import { freshGoogle, GOOGLE, idToken, stubGoogle } from "./helpers/google.ts";

/**
 * The `validateUserInfo` backstop on its own. Better Auth's own `disableSignUp` refuses a sign-up
 * before the backstop is ever reached, so this file wraps `betterAuth` to drop Google's
 * `disableSignUp` and `disableImplicitSignUp`: only the backstop is left between a posted Google
 * id token and a new user row.
 */
vi.mock("better-auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("better-auth")>();
  return {
    ...actual,
    betterAuth: ((options: { socialProviders?: { google?: object } }) => {
      const google = options.socialProviders?.google;
      if (google) {
        options.socialProviders = {
          ...options.socialProviders,
          google: { ...google, disableSignUp: false, disableImplicitSignUp: false },
        };
      }
      return actual.betterAuth(options as never);
    }) as unknown as typeof actual.betterAuth,
  };
});

let h: AuthHarness;
let google: AuthProvider;

beforeAll(async () => {
  h = await startAuth();
  google = h.build({ google: GOOGLE });
});

afterAll(async () => {
  await h.stop();
});

describe("validateUserInfo backstop", () => {
  it("refuses a posted Google id token for an unknown email with signup_disabled", async () => {
    const who = freshGoogle();
    const before = (await h.database.db.select({ n: count() }).from(fixtureTables.appUser))[0].n;

    const restore = stubGoogle(who);
    let response: Response;
    try {
      response = await google.handler(
        new Request(`${BASE_URL}/api/auth/sign-in/social`, {
          method: "POST",
          headers: { "content-type": "application/json", origin: BASE_URL },
          body: JSON.stringify({
            provider: "google",
            idToken: { token: idToken(who) },
            requestSignUp: true,
          }),
        }),
      );
    } finally {
      restore();
    }

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: "signup_disabled" });
    const after = (await h.database.db.select({ n: count() }).from(fixtureTables.appUser))[0].n;
    expect(after).toBe(before);
  });
});
