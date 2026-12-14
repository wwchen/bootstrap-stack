import { createMailer } from "@wwchen/stack-notify";
import { count } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { betterAuthProvider } from "../src/better-auth/index.ts";
import { betterAuthInstance } from "../src/better-auth/instance.ts";
import { createAuth, DEFAULT_ASSUME } from "../src/index.ts";
import {
  type AuthHarness,
  BASE_URL,
  fixtureTables,
  headersWith,
  SECRET,
  signInByMagicLink,
  startAuth,
} from "./helpers/auth.ts";

/**
 * The opt-in password: an app that keeps passwords turns on `emailAndPassword` and reaches Better Auth only in-process, through `StackAuth`; these tests call the instance behind the provider directly. Sign-up stays off and the HTTP sign-in route stays unserved.
 */

let h: AuthHarness;
const PASSWORD = "correct horse battery staple";

beforeAll(async () => {
  h = await startAuth();
});

afterAll(async () => {
  await h.stop();
});

const withPasswords = () =>
  betterAuthProvider({ ...providerOptions(), emailAndPassword: { minPasswordLength: 12 } });

function providerOptions() {
  return {
    db: h.database.db,
    tables: fixtureTables,
    baseURL: BASE_URL,
    secret: SECRET,
    mailer: createMailer({ mode: "sink", sinkPath: h.sink }),
  };
}

/** An added user, signed in by magic link, who then sets a password through the instance behind the provider. */
async function userWithPassword(email: string) {
  const provider = withPasswords();
  await provider.users.add(email);
  const cookie = await signInByMagicLink(provider, h.sink, email);
  await betterAuthInstance(provider).api.setPassword({
    body: { newPassword: PASSWORD },
    headers: headersWith(cookie),
  });
  return provider;
}

const userCount = async () => {
  const [row] = await h.database.db.select({ n: count() }).from(fixtureTables.appUser);
  return row?.n;
};

describe("emailAndPassword (opt-in)", () => {
  it("lets an added user with a password sign in through instance.api.signInEmail", async () => {
    const provider = await userWithPassword("pat@example.com");
    const result = await betterAuthInstance(provider).api.signInEmail({
      body: { email: "pat@example.com", password: PASSWORD },
    });
    expect(result.user.email).toBe("pat@example.com");
    expect(result.token).toEqual(expect.any(String));
  });

  it("refuses an unknown email and creates no user", async () => {
    const provider = withPasswords();
    const users = await userCount();
    await expect(
      betterAuthInstance(provider).api.signInEmail({
        body: { email: "nobody@example.com", password: PASSWORD },
      }),
    ).rejects.toThrow();
    expect(await userCount()).toBe(users);
  });

  it("never signs anyone up, even with the option on", async () => {
    const provider = withPasswords();
    const users = await userCount();
    await expect(
      betterAuthInstance(provider).api.signUpEmail({
        body: { email: "signup@example.com", password: PASSWORD, name: "Nobody" },
      }),
    ).rejects.toThrow();
    expect(await userCount()).toBe(users);
  });

  it("applies the password length options", async () => {
    const provider = withPasswords();
    await provider.users.add("short@example.com");
    const cookie = await signInByMagicLink(provider, h.sink, "short@example.com");
    await expect(
      betterAuthInstance(provider).api.setPassword({
        body: { newPassword: "too-short" },
        headers: headersWith(cookie),
      }),
    ).rejects.toThrow();
  });

  it("keeps the HTTP sign-in route unserved", async () => {
    await userWithPassword("route-pw@example.com");
    const auth = createAuth({ provider: withPasswords(), assume: DEFAULT_ASSUME });
    const response = await auth.handler(
      new Request(`${BASE_URL}/api/auth/sign-in/email`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: BASE_URL },
        body: JSON.stringify({ email: "route-pw@example.com", password: PASSWORD }),
      }),
    );
    expect(response.status).toBe(404);
  });

  // Each would be a second password door over HTTP.
  it.each([
    ["/api/auth/change-password", { currentPassword: PASSWORD, newPassword: `${PASSWORD}!` }],
    ["/api/auth/verify-password", { password: PASSWORD }],
  ])("does not serve %s over HTTP, even to a signed-in user", async (path, body) => {
    const email = `served-${path.split("/").at(-1)}@example.com`;
    const provider = await userWithPassword(email);
    const cookie = await signInByMagicLink(provider, h.sink, email);
    const auth = createAuth({ provider, assume: DEFAULT_ASSUME });
    const response = await auth.handler(
      new Request(`${BASE_URL}${path}`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: BASE_URL, cookie },
        body: JSON.stringify(body),
      }),
    );
    expect(response.status).toBe(404);
    // Still there in-process, for the app's own server action.
    await expect(
      betterAuthInstance(provider).api.verifyPassword({
        body: { password: PASSWORD },
        headers: headersWith(cookie),
      }),
    ).resolves.toBeTruthy();
  });
});

describe("without emailAndPassword", () => {
  it("makes password sign-in impossible, even for a user who has a password", async () => {
    await userWithPassword("legacy@example.com");
    const provider = betterAuthProvider(providerOptions());
    await expect(
      betterAuthInstance(provider).api.signInEmail({
        body: { email: "legacy@example.com", password: PASSWORD },
      }),
    ).rejects.toThrow();
  });
});
