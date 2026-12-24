import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { countSinkLines, createMailer, waitForLink } from "@wwchen/stack-notify";
import { count, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { authTables, betterAuthProvider } from "../src/better-auth/index.ts";
import { betterAuthInstance } from "../src/better-auth/instance.ts";
import type { AuthProvider } from "../src/types.ts";
import {
  type AuthHarness,
  BASE_URL,
  fixtureSignUpLimit,
  fixtureTables,
  headersWith,
  SECRET,
  sessionCookie,
  signInByMagicLink,
  startAuth,
} from "./helpers/auth.ts";
import { startTestDatabase, type TestDatabase } from "./helpers/database.ts";
import {
  freshGoogle,
  GOOGLE,
  idTokenSignIn,
  redirectSignIn,
  returnFromGoogle,
} from "./helpers/google.ts";
import { inServerAction } from "./helpers/server-action.ts";

/**
 * The self-hosted Better Auth provider against a throwaway database: invite-only magic links and Google, and the endpoints it must not serve. The sink file is the inbox.
 */

let h: AuthHarness;

beforeAll(async () => {
  h = await startAuth();
});

afterAll(async () => {
  await h.stop();
});

const userCount = async () => {
  const [{ n }] = await h.database.db.select({ n: count() }).from(fixtureTables.appUser);
  return n;
};

async function requestLink(email: string, next = "/"): Promise<string> {
  const before = countSinkLines(h.sink);
  expect(
    await h.provider.signIn.magicLink(email, next, `/sign-in?next=${encodeURIComponent(next)}`),
  ).toEqual({ ok: true });
  return waitForLink(h.sink, before, 2_000);
}

function post(path: string, body: object, cookie?: string): Request {
  return new Request(`${BASE_URL}/api/auth${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: BASE_URL,
      ...(cookie ? { cookie } : {}),
    },
    body: JSON.stringify(body),
  });
}

describe("no sign-in limit", () => {
  // Asserted on the option, not the context: left unset, Better Auth enables it in production only, so a test run would pass either way.
  it("turns Better Auth's own limiter off, which it would otherwise turn on in production", () => {
    expect(betterAuthInstance(h.provider).options.rateLimit).toEqual({ enabled: false });
  });
});

describe("magic link", () => {
  it("sends an added user a link that signs them in once", async () => {
    await h.provider.users.add("once@example.com");

    const link = await requestLink("once@example.com", "/things");
    expect(link).toContain(`${BASE_URL}/api/auth/magic-link/verify?token=`);

    const first = await h.provider.handler(new Request(link));
    expect(first.status).toBe(302);
    expect(new URL(first.headers.get("location") ?? "", link).pathname).toBe("/things");
    expect(sessionCookie(first)).toBeDefined();

    const second = await h.provider.handler(new Request(link));
    expect(second.status).toBe(302);
    const refused = new URL(second.headers.get("location") ?? "", link);
    expect(refused.pathname).toBe("/sign-in");
    expect(refused.searchParams.get("next")).toBe("/things");
    expect(refused.searchParams.get("error")).not.toBeNull();
    expect(sessionCookie(second)).toBeUndefined();
  });

  it("a link opened twice lands where its request said a refused one does", async () => {
    await h.provider.users.add("refused-at@example.com");
    const before = countSinkLines(h.sink);
    await h.provider.signIn.magicLink("refused-at@example.com", "/things", "/login?next=%2Fthings");
    const link = await waitForLink(h.sink, before, 2_000);
    await h.provider.handler(new Request(link));

    const second = await h.provider.handler(new Request(link));

    const refused = new URL(second.headers.get("location") ?? "", link);
    expect(refused.pathname).toBe("/login");
    expect(refused.searchParams.get("next")).toBe("/things");
    expect(refused.searchParams.get("error")).not.toBeNull();
  });

  it("magic link for an unknown address sends nothing and returns ok", async () => {
    await h.provider.users.add("known@example.com");
    const known = await h.provider.signIn.magicLink("known@example.com", "/", "/sign-in?next=%2F");
    const before = countSinkLines(h.sink);
    const users = await userCount();

    const unknown = await h.provider.signIn.magicLink(
      "nobody@example.com",
      "/",
      "/sign-in?next=%2F",
    );

    expect(unknown).toEqual(known);
    expect(countSinkLines(h.sink)).toBe(before);
    expect(await userCount()).toBe(users);
  });

  it("answers the route's own request for an unknown address exactly as for a known one", async () => {
    await h.provider.users.add("route-known@example.com");
    const known = await h.provider.handler(
      post("/sign-in/magic-link", { email: "route-known@example.com" }),
    );
    const before = countSinkLines(h.sink);

    const unknown = await h.provider.handler(
      post("/sign-in/magic-link", { email: "route-nobody@example.com" }),
    );

    expect(unknown.status).toBe(known.status);
    expect(await unknown.json()).toEqual(await known.json());
    expect(countSinkLines(h.sink)).toBe(before);
  });

  it("refuses an address that is not an email with invalid_email", async () => {
    expect(await h.provider.signIn.magicLink("not an email", "/", "/sign-in?next=%2F")).toEqual({
      ok: false,
      code: "invalid_email",
    });
  });

  it("stores the token hashed, so the database holds no working link", async () => {
    await h.provider.users.add("hashed@example.com");
    const link = await requestLink("hashed@example.com");
    const token = new URL(link).searchParams.get("token") ?? "";
    expect(token).not.toBe("");

    const { verification } = fixtureTables;
    const rows = await h.database.db
      .select({ identifier: verification.identifier })
      .from(verification);
    expect(rows.length).toBeGreaterThan(0);
    const identifiers = rows.map((row) => row.identifier);
    // Better Auth keys the row `magic-link:<stored token>`, so a raw token shows up as a substring, never as the whole identifier: check containment, and that the hash is there.
    expect(identifiers.filter((id) => id.includes(token))).toEqual([]);
    const hashed = createHash("sha256").update(token).digest("base64url");
    expect(identifiers).toContain(`magic-link:${hashed}`);
  });

  it("stops a link working after magicLinkTtlSeconds", async () => {
    const short = h.build({ magicLinkTtlSeconds: 1 });
    await short.users.add("ttl@example.com");
    const before = countSinkLines(h.sink);
    expect(await short.signIn.magicLink("ttl@example.com", "/", "/sign-in?next=%2F")).toEqual({
      ok: true,
    });
    const link = await waitForLink(h.sink, before, 2_000);

    await new Promise((resolve) => setTimeout(resolve, 1_500));
    const response = await short.handler(new Request(link));

    expect(sessionCookie(response)).toBeUndefined();
    expect(
      new URL(response.headers.get("location") ?? "", link).searchParams.get("error"),
    ).not.toBeNull();
  });

  it("does not let a link sent before removal sign anyone in or create a user", async () => {
    const user = await h.provider.users.add("leaver@example.com");
    const link = await requestLink("leaver@example.com");
    await h.provider.users.remove(user.id);
    const users = await userCount();

    const response = await h.provider.handler(new Request(link));

    expect(sessionCookie(response)).toBeUndefined();
    expect(new URL(response.headers.get("location") ?? "", link).searchParams.get("error")).toBe(
      "new_user_signup_disabled",
    );
    expect(await userCount()).toBe(users);
  });

  it("touches no count when sign-up is closed", async () => {
    const counts = () => h.database.db.select().from(fixtureSignUpLimit);
    const before = await counts();
    await h.provider.users.add("closed-member@example.com");

    await requestLink("closed-member@example.com");
    expect(
      await h.provider.signIn.magicLink("closed-stranger@example.com", "/", "/sign-in?next=%2F"),
    ).toEqual({
      ok: true,
    });

    expect(await counts()).toEqual(before);
  });
});

describe("sessions", () => {
  it("reads the signed-in user, with their role, as an AppUser", async () => {
    const admin = await h.provider.users.add("boss@example.com", "admin");
    const before = Date.now();
    const cookie = await signInByMagicLink(h.provider, h.sink, "boss@example.com");

    const current = await h.provider.getSession(headersWith(cookie));

    expect(current?.user).toEqual({
      id: admin.id,
      email: "boss@example.com",
      name: admin.name,
      role: "admin",
      createdAt: admin.createdAt,
    });
    expect(current?.expiresAt.getTime()).toBeGreaterThan(Date.now() + 29 * 24 * 3600 * 1000);
    // When this session signed in: the reset window counts from it.
    expect(current?.createdAt.getTime()).toBeGreaterThanOrEqual(before - 1000);
    expect(current?.createdAt.getTime()).toBeLessThanOrEqual(Date.now());
  });

  it("answers null with no cookie", async () => {
    expect(await h.provider.getSession(new Headers())).toBeNull();
  });

  it("removed user's existing session stops working", async () => {
    const user = await h.provider.users.add("sam@example.com");
    const cookie = await signInByMagicLink(h.provider, h.sink, "sam@example.com");
    expect(await h.provider.getSession(headersWith(cookie))).not.toBeNull();

    await h.provider.users.remove(user.id);

    expect(await h.provider.getSession(headersWith(cookie))).toBeNull();
  });

  it("email is normalised; variants are the same person", async () => {
    const will = await h.provider.users.add(" Will@Example.COM ");
    expect(will.email).toBe("will@example.com");
    await expect(h.provider.users.add("will@example.com")).rejects.toMatchObject({
      name: "DuplicateUserError",
    });

    for (const variant of ["WILL@example.com", "  will@EXAMPLE.com "]) {
      const cookie = await signInByMagicLink(h.provider, h.sink, variant);

      const current = await h.provider.getSession(headersWith(cookie));
      expect(current?.user.email).toBe("will@example.com");
      expect(current?.user.id).toBe(will.id);
    }
  });

  it("signs out: the session is gone", async () => {
    await h.provider.users.add("bye@example.com");
    const cookie = await signInByMagicLink(h.provider, h.sink, "bye@example.com");

    await h.provider.signOut(headersWith(cookie));

    expect(await h.provider.getSession(headersWith(cookie))).toBeNull();
  });

  it("sets an HttpOnly, SameSite=Lax cookie, not Secure over http", async () => {
    await h.provider.users.add("cookie@example.com");
    const response = await h.provider.handler(new Request(await requestLink("cookie@example.com")));
    const cookie = response.headers.getSetCookie().find((c) => c.includes("session_token="));

    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    expect(cookie).not.toMatch(/Secure/i);
  });

  it("sets a Secure cookie when the base URL is https", async () => {
    const https = "https://app.example.test";
    const secure = h.build({ baseURL: https });
    await secure.users.add("secure@example.com");
    const before = countSinkLines(h.sink);
    await secure.signIn.magicLink("secure@example.com", "/", "/sign-in?next=%2F");
    const link = await waitForLink(h.sink, before, 2_000);
    expect(link.startsWith(`${https}/`)).toBe(true);

    const response = await secure.handler(new Request(link));
    const cookie = response.headers.getSetCookie().find((c) => c.includes("session_token="));

    expect(cookie).toMatch(/^__Secure-/);
    expect(cookie).toMatch(/; Secure/i);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
  });
});

describe("Google", () => {
  let google: AuthProvider;

  beforeAll(() => {
    google = h.build({ google: GOOGLE });
  });

  const accountsOf = async (userId: string) => {
    const { account } = fixtureTables;
    return h.database.db.select().from(account).where(eq(account.userId, userId));
  };

  it("Google sign-in for an unknown email creates no user", async () => {
    const users = await userCount();

    const location = await redirectSignIn(google, freshGoogle());

    expect(location.pathname).toBe("/sign-in");
    expect(location.searchParams.get("error")).toBe("signup_disabled");
    expect(await userCount()).toBe(users);
  });

  it("creates no user even when the caller asks to sign up (redirect flow)", async () => {
    const users = await userCount();

    const location = await redirectSignIn(google, freshGoogle(), { requestSignUp: true });

    expect(location.searchParams.get("error")).toBe("signup_disabled");
    expect(await userCount()).toBe(users);
  });

  it("creates no user from a posted id token, even with requestSignUp", async () => {
    const users = await userCount();

    const plain = await idTokenSignIn(google, freshGoogle());
    const asked = await idTokenSignIn(google, freshGoogle(), { requestSignUp: true });

    expect(plain.status).toBeGreaterThanOrEqual(400);
    // Better Auth's own refusal: the provider's disableSignUp is honoured on the id-token path since 1.7.7 (401 OAUTH_LINK_ERROR "signup disabled"; 1.7.6 reached the backstop and answered 403). The validateUserInfo backstop is tested on its own in better-auth-backstop.test.ts.
    expect(asked.status).toBe(401);
    expect(await asked.clone().json()).toMatchObject({ message: "signup disabled" });
    expect(sessionCookie(plain)).toBeUndefined();
    expect(sessionCookie(asked)).toBeUndefined();
    expect(await userCount()).toBe(users);
  });

  // GHSA-965c-763c-88jm (fixed in 1.7.7): an OAuth `state` value, started with attacker-chosen additionalData, must never be accepted as a magic-link token for another user.
  it("does not accept an OAuth state as a magic link for an added user", async () => {
    const victim = await h.provider.users.add("ghsa-victim@example.com");
    const start = await google.handler(
      post("/sign-in/social", {
        provider: "google",
        callbackURL: "/",
        disableRedirect: true,
        additionalData: { type: "magic-link", email: victim.email },
      }),
    );
    const { url } = (await start.json()) as { url: string };
    const state = new URL(url).searchParams.get("state") ?? "";
    expect(state).not.toBe("");

    const { verification } = fixtureTables;
    const identifiers = (
      await h.database.db.select({ identifier: verification.identifier }).from(verification)
    ).map((row) => row.identifier);
    const candidates = new Set<string>([state]);
    for (const id of identifiers) {
      candidates.add(id);
      candidates.add(id.replace(/^auth-state:/, ""));
    }

    for (const token of candidates) {
      const response = await google.handler(
        new Request(
          `${BASE_URL}/api/auth/magic-link/verify?token=${encodeURIComponent(token)}&callbackURL=/&errorCallbackURL=/sign-in`,
        ),
      );
      expect(sessionCookie(response)).toBeUndefined();
      const location = new URL(response.headers.get("location") ?? "", BASE_URL);
      expect(location.searchParams.get("error")).toBe("INVALID_TOKEN");
    }
  });

  it("links Google to an added user on first sign-in and keeps none of Google's tokens", async () => {
    const who = freshGoogle();
    const pat = await h.provider.users.add(who.email);

    // Google reports the address in its own casing; users are stored lowercase.
    const response = await idTokenSignIn(google, {
      ...who,
      email: who.email.replace("pat", "Pat"),
    });

    expect(response.status).toBe(200);
    const cookie = sessionCookie(response);
    if (!cookie) throw new Error("no session cookie");
    expect((await google.getSession(headersWith(cookie)))?.user.id).toBe(pat.id);
    const accounts = await accountsOf(pat.id);
    expect(accounts).toHaveLength(1);
    expect(accounts[0]).toMatchObject({
      providerId: "google",
      accountId: who.sub,
      accessToken: null,
      refreshToken: null,
      idToken: null,
    });

    // And again through the redirect flow, which updates the account: still no tokens.
    const location = await redirectSignIn(google, who);
    expect(location.searchParams.get("error")).toBeNull();
    const again = await accountsOf(pat.id);
    expect(again).toHaveLength(1);
    expect(again[0]).toMatchObject({ accessToken: null, refreshToken: null, idToken: null });
  });

  it("does not link an added user to a Google email Google has not verified", async () => {
    const who = { ...freshGoogle(), verified: false };
    const pat = await h.provider.users.add(who.email);

    const location = await redirectSignIn(google, who);

    expect(location.pathname).toBe("/sign-in");
    expect(location.searchParams.get("error")).toBe("account_not_linked");
    expect(await accountsOf(pat.id)).toHaveLength(0);
  });

  it("starts the redirect flow for signIn.oauth", async () => {
    const result = await google.signIn.oauth("google", "/things", "/sign-in?next=%2Fthings");

    if (!result.ok || !result.redirect) throw new Error("no redirect");
    const url = new URL(result.redirect);
    expect(`${url.origin}${url.pathname}`).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(url.searchParams.get("redirect_uri")).toBe(`${BASE_URL}/api/auth/callback/google`);
    expect(url.searchParams.get("state")).toBeTruthy();
  });

  it("signIn.oauth for an unknown email lands where it said a refused sign-in does", async () => {
    // A server action's scope, where `nextCookies()` writes the flow's state cookie.
    const { result, setCookies } = await inServerAction({}, () =>
      google.signIn.oauth("google", "/things", "/login?next=%2Fthings"),
    );
    if (!result.ok || !result.redirect) throw new Error("no redirect");

    const location = await returnFromGoogle(google, freshGoogle(), result.redirect, setCookies);

    expect(location.pathname).toBe("/login");
    expect(location.searchParams.get("next")).toBe("/things");
    expect(location.searchParams.get("error")).toBe("signup_disabled");
  });

  // Where Next sends Google's answer in an app that sets `trailingSlash`.
  it("signs an added user in when Google's answer arrives at the path with a trailing slash", async () => {
    const who = freshGoogle();
    await h.provider.users.add(who.email);
    const { result, setCookies } = await inServerAction({}, () =>
      google.signIn.oauth("google", "/things", "/sign-in?next=%2Fthings"),
    );
    if (!result.ok || !result.redirect) throw new Error("no redirect");

    const location = await returnFromGoogle(
      google,
      who,
      result.redirect,
      setCookies,
      "/callback/google/",
    );

    expect(`${location.pathname}${location.search}`).toBe("/things");
  });

  it("answers unavailable for a provider that is not configured", async () => {
    expect(await google.signIn.oauth("github", "/", "/sign-in?next=%2F")).toEqual({
      ok: false,
      code: "unavailable",
    });
    expect(await h.provider.signIn.oauth("google", "/", "/sign-in?next=%2F")).toEqual({
      ok: false,
      code: "unavailable",
    });
  });
});

describe("Better Auth endpoints the provider does not serve", () => {
  it("has no /admin/* endpoints, even for an admin", async () => {
    const admin = await h.provider.users.add("root@example.com", "admin");
    const other = await h.provider.users.add("other@example.com");
    const cookie = await signInByMagicLink(h.provider, h.sink, "root@example.com");

    const impersonate = await h.provider.handler(
      post("/admin/impersonate-user", { userId: other.id }, cookie),
    );
    const setRole = await h.provider.handler(
      post("/admin/set-role", { userId: other.id, role: "admin" }, cookie),
    );

    expect(impersonate.status).toBe(404);
    expect(setRole.status).toBe(404);
    const roles = (await h.provider.users.list()).filter((u) => u.id === other.id);
    expect(roles.map((u) => u.role)).toEqual(["user"]);
    expect(admin.role).toBe("admin");
  });

  it("takes no role from a caller: /update-user cannot make anyone admin", async () => {
    const member = await h.provider.users.add("member@example.com");
    const cookie = await signInByMagicLink(h.provider, h.sink, "member@example.com");

    const response = await h.provider.handler(post("/update-user", { role: "admin" }, cookie));

    expect(response.status).toBeGreaterThanOrEqual(400);
    const after = (await h.provider.users.list()).find((u) => u.id === member.id);
    expect(after?.role).toBe("user");
  });

  it("leaves a name update alone when sign-up is closed", async () => {
    const email = "closed-name@example.com";
    await h.provider.users.add(email);
    const cookie = await signInByMagicLink(h.provider, h.sink, email);

    const response = await h.provider.handler(
      post("/update-user", { name: "M".repeat(150) }, cookie),
    );

    expect(response.status).toBe(200);
    const [row] = await h.database.db
      .select()
      .from(fixtureTables.appUser)
      .where(eq(fixtureTables.appUser.email, email));
    expect(row.name).toBe("M".repeat(150));
  });

  it("refuses an email-and-password sign-up and creates no user", async () => {
    const users = await userCount();

    const response = await h.provider.handler(
      post("/sign-up/email", {
        email: "signup@example.com",
        password: "correct horse battery",
        name: "Nobody",
      }),
    );

    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(response.status).toBeLessThan(500);
    expect(await userCount()).toBe(users);
  });

  it("has no generic OAuth endpoints", async () => {
    const response = await h.provider.handler(
      post("/sign-in/oauth2", { providerId: "anything", callbackURL: "/" }),
    );
    expect(response.status).toBe(404);
  });
});

describe("custom user table name is honoured", () => {
  let database: TestDatabase;
  let sinkDir: string;

  beforeAll(async () => {
    database = await startTestDatabase({
      migrationsFolder: fileURLToPath(new URL("./fixtures/user-table/drizzle", import.meta.url)),
    });
    sinkDir = mkdtempSync(join(tmpdir(), "stack-auth-user-"));
  });

  afterAll(async () => {
    rmSync(sinkDir, { recursive: true, force: true });
    await database.stop();
  });

  it("stores and signs in users from the `user` table", async () => {
    const tables = authTables({ userTable: "user" });
    const sink = join(sinkDir, "links.log");
    const provider = betterAuthProvider({
      db: database.db,
      tables,
      baseURL: BASE_URL,
      secret: SECRET,
      mailer: createMailer({ mode: "sink", sinkPath: sink }),
    });

    const added = await provider.users.add("kept@example.com", "admin");
    const cookie = await signInByMagicLink(provider, sink, "kept@example.com");

    expect((await provider.getSession(headersWith(cookie)))?.user.id).toBe(added.id);
    const rows = await database.db.execute(sql`select id, email, role from "user"`);
    expect(rows.rows).toEqual([{ id: added.id, email: "kept@example.com", role: "admin" }]);
    const appUser = await database.db.execute(sql`select to_regclass('app_user') as t`);
    expect(appUser.rows).toEqual([{ t: null }]);
  });
});
