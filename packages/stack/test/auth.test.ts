import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createAuth } from "../src/auth/index.ts";
import type { AuthProvider } from "../src/auth/types.ts";
import { resetRateLimits } from "../src/http/rate-limit.ts";
import { countSinkLines, waitForMagicLink } from "../src/mail/index.ts";
import { inServerAction, thrownBy } from "../src/testing/next.ts";
import {
  type AuthHarness,
  BASE_URL,
  headersWith,
  sessionCookie,
  signInByMagicLink,
  startAuth,
} from "./helpers/auth.ts";
import { GOOGLE } from "./helpers/google.ts";

/**
 * `createAuth` over the Better Auth provider and a throwaway database, with the sign-in functions
 * run inside a real Next server-action scope (`inServerAction`), as the app's `"use server"`
 * wrappers run them. A recording provider checks what reaches any provider.
 */

let h: AuthHarness;

beforeAll(async () => {
  h = await startAuth();
});

afterAll(async () => {
  await h.stop();
});

beforeEach(() => {
  resetRateLimits();
});

let ipCounter = 0;
/** A caller address no other test uses, so budgets never leak between tests. */
const freshIp = () => `203.0.113.${++ipCounter}`;

function recordingProvider(): AuthProvider {
  return {
    handler: vi.fn(async () => new Response("from provider")),
    getSession: vi.fn(async () => null),
    signIn: {
      magicLink: vi.fn(async () => ({ ok: true as const })),
      oauth: vi.fn(async () => ({ ok: true as const, redirect: "https://idp.example/authorize" })),
    },
    signOut: vi.fn(async () => {}),
    users: {
      add: vi.fn(),
      remove: vi.fn(),
      setRole: vi.fn(),
      list: vi.fn(),
    },
  };
}

const asAction = <T>(
  fn: () => Promise<T>,
  headers: HeadersInit = { "x-forwarded-for": freshIp() },
) => inServerAction(headers, fn).then(({ result }) => result);

describe("sign-in functions pass only a safe next to the provider", () => {
  it("requestMagicLink", async () => {
    const provider = recordingProvider();
    const auth = createAuth({ provider });

    await asAction(() => auth.requestMagicLink({ email: "pat@example.com", next: "//evil.com" }));
    await asAction(() => auth.requestMagicLink({ email: "pat@example.com", next: "/things?x=1" }));
    await asAction(() => auth.requestMagicLink({ email: "pat@example.com" }));

    expect(vi.mocked(provider.signIn.magicLink).mock.calls).toEqual([
      ["pat@example.com", "/"],
      ["pat@example.com", "/things?x=1"],
      ["pat@example.com", "/"],
    ]);
  });

  it("startGoogleSignIn", async () => {
    const provider = recordingProvider();
    const auth = createAuth({ provider });

    expect(await asAction(() => auth.startGoogleSignIn("https://evil.com"))).toEqual({
      ok: true,
      redirect: "https://idp.example/authorize",
    });
    await asAction(() => auth.startGoogleSignIn("/things"));
    await asAction(() => auth.startGoogleSignIn());

    expect(vi.mocked(provider.signIn.oauth).mock.calls).toEqual([
      ["google", "/"],
      ["google", "/things"],
      ["google", "/"],
    ]);
  });
});

describe("sign-in budget", () => {
  it("refuses requestMagicLink with rate_limited once the hourly budget is spent", async () => {
    const auth = createAuth({ provider: h.provider, rateLimitPerHour: 2 });
    const caller = { "x-forwarded-for": freshIp() };
    const request = () =>
      asAction(() => auth.requestMagicLink({ email: "nobody@example.com" }), caller);

    expect(await request()).toEqual({ ok: true });
    expect(await request()).toEqual({ ok: true });
    expect(await request()).toEqual({ ok: false, code: "rate_limited" });

    // Another caller has a budget of its own.
    expect(await asAction(() => auth.requestMagicLink({ email: "nobody@example.com" }))).toEqual({
      ok: true,
    });
  });

  it("counts the client address the trusted proxies report, not the spoofable first entry", async () => {
    const auth = createAuth({ provider: h.provider, rateLimitPerHour: 1, trustedProxyHops: 1 });
    const client = freshIp();
    const request = (spoofed: string) =>
      asAction(() => auth.requestMagicLink({ email: "nobody@example.com" }), {
        "x-forwarded-for": `${spoofed}, ${client}, 10.0.0.1`,
      });

    expect(await request(freshIp())).toEqual({ ok: true });
    expect(await request(freshIp())).toEqual({ ok: false, code: "rate_limited" });
  });

  it("is shared with the /api/auth route, so a raw POST cannot go around it", async () => {
    const auth = createAuth({ provider: h.provider, rateLimitPerHour: 2 });
    const ip = freshIp();
    const routePost = () =>
      auth.handler(
        new Request(`${BASE_URL}/api/auth/sign-in/magic-link`, {
          method: "POST",
          headers: { "content-type": "application/json", origin: BASE_URL, "x-forwarded-for": ip },
          body: JSON.stringify({ email: "nobody@example.com", callbackURL: "/" }),
        }),
      );

    expect((await routePost()).status).toBe(200);
    expect(
      await asAction(() => auth.requestMagicLink({ email: "nobody@example.com" }), {
        "x-forwarded-for": ip,
      }),
    ).toEqual({ ok: true });

    const refused = await routePost();
    expect(refused.status).toBe(429);
    expect(refused.headers.get("retry-after")).not.toBeNull();
  });

  it("is spent by starting a Google sign-in too", async () => {
    const provider = recordingProvider();
    const auth = createAuth({ provider, rateLimitPerHour: 1 });
    const caller = { "x-forwarded-for": freshIp() };

    expect((await asAction(() => auth.startGoogleSignIn("/"), caller)).ok).toBe(true);
    expect(
      await asAction(() => auth.requestMagicLink({ email: "pat@example.com" }), caller),
    ).toEqual({ ok: false, code: "rate_limited" });
    expect(await asAction(() => auth.startGoogleSignIn("/"), caller)).toEqual({
      ok: false,
      code: "rate_limited",
    });
    expect(provider.signIn.oauth).toHaveBeenCalledTimes(1);
    expect(provider.signIn.magicLink).not.toHaveBeenCalled();
  });
});

describe("startGoogleSignIn with Better Auth", () => {
  it("answers Google's URL and writes the state cookie through the server action", async () => {
    const auth = createAuth({ provider: h.build({ google: GOOGLE }) });

    const { result, setCookies } = await inServerAction({ "x-forwarded-for": freshIp() }, () =>
      auth.startGoogleSignIn("/things"),
    );

    expect(result.ok).toBe(true);
    const redirect = new URL((result as { redirect: string }).redirect);
    expect(`${redirect.origin}${redirect.pathname}`).toBe(
      "https://accounts.google.com/o/oauth2/v2/auth",
    );
    // The signed state cookie that binds the flow to this browser (security rule 3).
    const state = setCookies.find((line) => line.startsWith("better-auth.state="));
    expect(state).toBeDefined();
    expect(state).toMatch(/HttpOnly/i);
  });

  it("answers unavailable when the provider has no Google", async () => {
    const auth = createAuth({ provider: h.provider });
    expect(await asAction(() => auth.startGoogleSignIn("/"))).toEqual({
      ok: false,
      code: "unavailable",
    });
  });
});

describe("handler", () => {
  const auth = () => createAuth({ provider: h.provider });

  it.each([
    ["POST", "/api/auth/sign-in/email"],
    ["GET", "/api/auth/sign-in/email"],
    ["POST", "/api/auth/sign-in/email/"],
    ["POST", "/api/auth/sign-in/email?x=1"],
    ["POST", "/api/auth/sign-in/%65mail"],
    ["POST", "/api/auth/change-password"],
    ["POST", "/api/auth/Change-Password/"],
    ["POST", "/api/auth/verify-password"],
    ["POST", "/api/auth/verify-password?x=1"],
  ])("answers 404 for %s %s", async (method, path) => {
    const response = await auth().handler(
      new Request(`${BASE_URL}${path}`, {
        method,
        headers: { "content-type": "application/json", origin: BASE_URL },
        ...(method === "POST"
          ? { body: JSON.stringify({ email: "a@example.com", password: "x" }) }
          : {}),
      }),
    );
    expect(response.status).toBe(404);
  });

  it("hands every other path to the provider", async () => {
    const provider = recordingProvider();
    const request = new Request(`${BASE_URL}/api/auth/get-session`);
    const response = await createAuth({ provider }).handler(request);
    expect(await response.text()).toBe("from provider");
    expect(provider.handler).toHaveBeenCalledWith(request);
  });

  it("serves a magic link's verification", async () => {
    await h.provider.users.add("route@example.com");
    const before = countSinkLines(h.sink);
    expect(await h.provider.signIn.magicLink("route@example.com", "/things")).toEqual({ ok: true });
    const link = await waitForMagicLink(h.sink, before, 2_000);

    const response = await auth().handler(new Request(link));
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe(`${BASE_URL}/things`);
    expect(sessionCookie(response)).toBeDefined();
  });
});

describe("sessions", () => {
  let userCookie: string;
  let adminCookie: string;

  beforeAll(async () => {
    await h.provider.users.add("member@example.com");
    await h.provider.users.add("boss@example.com", "admin");
    userCookie = await signInByMagicLink(h.provider, h.sink, "member@example.com");
    adminCookie = await signInByMagicLink(h.provider, h.sink, "boss@example.com");
  });

  it("getSession reads the headers it is given", async () => {
    const auth = createAuth({ provider: h.provider });
    expect((await auth.getSession(headersWith(userCookie)))?.user.email).toBe("member@example.com");
    expect(await auth.getSession(new Headers())).toBeNull();
  });

  it("getSession with no argument reads the request's headers", async () => {
    const auth = createAuth({ provider: h.provider });
    const session = await asAction(() => auth.getSession(), { cookie: userCookie });
    expect(session?.user).toMatchObject({ email: "member@example.com", role: "user" });
    expect(await asAction(() => auth.getSession(), {})).toBeNull();
  });

  it("requireSession returns the session, or redirects to sign-in with a safe next", async () => {
    const auth = createAuth({ provider: h.provider });

    const session = await asAction(() => auth.requireSession("/things"), { cookie: userCookie });
    expect(session.user.email).toBe("member@example.com");

    expect(await asAction(() => thrownBy(() => auth.requireSession("/things?x=1")), {})).toBe(
      "redirect:/sign-in?next=%2Fthings%3Fx%3D1",
    );
    expect(await asAction(() => thrownBy(() => auth.requireSession()), {})).toBe(
      "redirect:/sign-in?next=%2F",
    );
    expect(await asAction(() => thrownBy(() => auth.requireSession("//evil.com")), {})).toBe(
      "redirect:/sign-in?next=%2F",
    );
  });

  it("requireAdmin returns an admin's session and is a 404 for anyone else", async () => {
    const auth = createAuth({ provider: h.provider });

    const session = await asAction(() => auth.requireAdmin(), { cookie: adminCookie });
    expect(session.user).toMatchObject({ email: "boss@example.com", role: "admin" });

    expect(await asAction(() => thrownBy(() => auth.requireAdmin()), { cookie: userCookie })).toBe(
      "http:404",
    );
    expect(await asAction(() => thrownBy(() => auth.requireAdmin()), {})).toBe(
      "redirect:/sign-in?next=%2F",
    );
  });

  it("signOut ends the session and clears its cookie", async () => {
    const auth = createAuth({ provider: h.provider });
    await h.provider.users.add("leaving@example.com");
    const cookie = await signInByMagicLink(h.provider, h.sink, "leaving@example.com");

    const { setCookies } = await inServerAction({ cookie }, () => auth.signOut());

    expect(await auth.getSession(headersWith(cookie))).toBeNull();
    const cleared = setCookies.find((line) => /session_token=/.test(line));
    expect(cleared).toMatch(/Max-Age=0/i);
  });

  it("signOut swallows a provider failure", async () => {
    const provider = recordingProvider();
    vi.mocked(provider.signOut).mockRejectedValueOnce(new Error("db down"));
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await expect(asAction(() => createAuth({ provider }).signOut(), {})).resolves.toBeUndefined();
      expect(error).toHaveBeenCalledWith("[auth] sign-out failed", { message: "db down" });
    } finally {
      error.mockRestore();
    }
  });
});

describe("users", () => {
  it("is the provider's user management", () => {
    const provider = recordingProvider();
    expect(createAuth({ provider }).users).toBe(provider.users);
  });
});
