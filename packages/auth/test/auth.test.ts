import { countSinkLines, waitForLink } from "@wwchen/stack-notify";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createAuth } from "../src/index.ts";
import type { AuthProvider } from "../src/types.ts";
import {
  type AuthHarness,
  authConfig,
  BASE_URL,
  headersWith,
  sessionCookie,
  signInByMagicLink,
  startAuth,
} from "./helpers/auth.ts";
import { GOOGLE } from "./helpers/google.ts";
import { inServerAction, thrownBy } from "./helpers/server-action.ts";

/**
 * `createAuth` over the Better Auth provider and a throwaway database, with the sign-in functions run inside a real Next server-action scope (`inServerAction`), as the app's `"use server"` wrappers run them. A recording provider checks what reaches any provider.
 */

let h: AuthHarness;

beforeAll(async () => {
  h = await startAuth();
});

afterAll(async () => {
  await h.stop();
});

let ipCounter = 0;
/** A caller address no other test uses. */
const freshIp = () => `203.0.113.${++ipCounter}`;

function recordingProvider(): AuthProvider {
  return {
    handler: vi.fn(async () => new Response("from provider")),
    getSession: vi.fn(async () => null),
    signIn: {
      magicLink: vi.fn(async () => ({ ok: true as const })),
      oauth: vi.fn(async () => ({ ok: true as const, redirect: "https://idp.example/authorize" })),
      linkWithoutMail: vi.fn(async () => null),
    },
    signOut: vi.fn(async () => {}),
    users: {
      add: vi.fn(),
      remove: vi.fn(),
      setRole: vi.fn(),
      list: vi.fn(),
    },
    assume: {
      setState: vi.fn(),
      userById: vi.fn(),
      userByEmail: vi.fn(),
      record: vi.fn(),
      endRecords: vi.fn(),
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
    const auth = createAuth({ provider, config: authConfig() });

    await asAction(() => auth.requestMagicLink({ email: "pat@example.com", next: "//evil.com" }));
    await asAction(() => auth.requestMagicLink({ email: "pat@example.com", next: "/things?x=1" }));
    await asAction(() => auth.requestMagicLink({ email: "pat@example.com" }));

    expect(vi.mocked(provider.signIn.magicLink).mock.calls).toEqual([
      ["pat@example.com", "/", "/sign-in?next=%2F"],
      ["pat@example.com", "/things?x=1", "/sign-in?next=%2Fthings%3Fx%3D1"],
      ["pat@example.com", "/", "/sign-in?next=%2F"],
    ]);
  });

  it("startGoogleSignIn", async () => {
    const provider = recordingProvider();
    const auth = createAuth({ provider, config: authConfig() });

    expect(await asAction(() => auth.startGoogleSignIn("https://evil.com"))).toEqual({
      ok: true,
      redirect: "https://idp.example/authorize",
    });
    await asAction(() => auth.startGoogleSignIn("/things"));
    await asAction(() => auth.startGoogleSignIn());

    expect(vi.mocked(provider.signIn.oauth).mock.calls).toEqual([
      ["google", "/", "/sign-in?next=%2F"],
      ["google", "/things", "/sign-in?next=%2Fthings"],
      ["google", "/", "/sign-in?next=%2F"],
    ]);
  });

  it("a next longer than 2,048 characters is not one", async () => {
    const provider = recordingProvider();
    const auth = createAuth({ provider, config: authConfig() });
    const long = `/${"a".repeat(2_048)}`;

    await asAction(() => auth.requestMagicLink({ email: "pat@example.com", next: long }));
    await asAction(() => auth.startGoogleSignIn(long));

    expect(vi.mocked(provider.signIn.magicLink).mock.calls).toEqual([
      ["pat@example.com", "/", "/sign-in?next=%2F"],
    ]);
    expect(vi.mocked(provider.signIn.oauth).mock.calls).toEqual([
      ["google", "/", "/sign-in?next=%2F"],
    ]);
  });
});

describe("the sign-in page's address", () => {
  const atLogin = (provider: AuthProvider) =>
    createAuth({ provider, config: authConfig({ signInPath: "/login" }) });

  it("is `signInPath`", () => {
    expect(atLogin(recordingProvider()).signInPath).toBe("/login");
    expect(createAuth({ provider: recordingProvider(), config: authConfig() }).signInPath).toBe(
      "/sign-in",
    );
  });

  it("is where requireSession sends a request without a session", async () => {
    const auth = atLogin(recordingProvider());
    expect(await asAction(() => thrownBy(() => auth.requireSession("/things?x=1")))).toBe(
      "redirect:/login?next=%2Fthings%3Fx%3D1",
    );
  });

  it("is where the provider is told a refused link or Google sign-in lands", async () => {
    const provider = recordingProvider();
    const auth = atLogin(provider);

    await asAction(() => auth.requestMagicLink({ email: "pat@example.com", next: "/things?x=1" }));
    await asAction(() => auth.startGoogleSignIn("/things"));

    expect(vi.mocked(provider.signIn.magicLink).mock.calls).toEqual([
      ["pat@example.com", "/things?x=1", "/login?next=%2Fthings%3Fx%3D1"],
    ]);
    expect(vi.mocked(provider.signIn.oauth).mock.calls).toEqual([
      ["google", "/things", "/login?next=%2Fthings"],
    ]);
  });
});

describe("no sign-in limit", () => {
  it("lets one caller ask for links and start Google sign-in again and again, and the route answers every POST", async () => {
    const provider = recordingProvider();
    const auth = createAuth({ provider, config: authConfig() });
    const caller = { "x-forwarded-for": freshIp() };
    for (let i = 0; i < 20; i++) {
      expect(
        await asAction(() => auth.requestMagicLink({ email: "pat@example.com" }), caller),
      ).toEqual({ ok: true });
      expect((await asAction(() => auth.startGoogleSignIn("/"), caller)).ok).toBe(true);
      const post = await auth.handler(
        new Request(`${BASE_URL}/api/auth/sign-in/magic-link`, {
          method: "POST",
          headers: caller,
          body: "{}",
        }),
      );
      expect(await post.text()).toBe("from provider");
    }
    expect(provider.signIn.magicLink).toHaveBeenCalledTimes(20);
    expect(provider.handler).toHaveBeenCalledTimes(20);
  });
});

describe("startGoogleSignIn with Better Auth", () => {
  it("answers Google's URL and writes the state cookie through the server action", async () => {
    const auth = createAuth({ provider: h.build({ google: GOOGLE }), config: authConfig() });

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
    const auth = createAuth({ provider: h.provider, config: authConfig() });
    expect(await asAction(() => auth.startGoogleSignIn("/"))).toEqual({
      ok: false,
      code: "unavailable",
    });
  });
});

describe("handler", () => {
  const auth = () => createAuth({ provider: h.provider, config: authConfig() });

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
    const response = await createAuth({ provider, config: authConfig() }).handler(request);
    expect(await response.text()).toBe("from provider");
    expect(provider.handler).toHaveBeenCalledWith(request);
  });

  /** A POST whose body arrives in `chunks` of 4 KiB, counting those read; `headers` may claim any length. */
  function streamed(chunks: number, headers: Record<string, string> = {}) {
    const read = { chunks: 0 };
    const body = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          if (read.chunks === chunks) return controller.close();
          read.chunks += 1;
          controller.enqueue(new Uint8Array(4_096).fill(97));
        },
      },
      { highWaterMark: 0 },
    );
    const init: RequestInit & { duplex: "half" } = {
      method: "POST",
      headers,
      body,
      duplex: "half",
    };
    return { read, request: new Request(`${BASE_URL}/api/auth/sign-in/social?x=1`, init) };
  }

  it("hands the provider a body of exactly 16 KiB, in a request that is otherwise the same", async () => {
    const provider = recordingProvider();
    const { request } = streamed(4, { "content-type": "application/json", "x-kept": "yes" });

    await createAuth({ provider, config: authConfig() }).handler(request);

    const handed = vi.mocked(provider.handler).mock.calls[0][0];
    expect(handed.method).toBe("POST");
    expect(handed.url).toBe(request.url);
    expect([...handed.headers]).toEqual([...request.headers]);
    expect(await handed.text()).toBe("a".repeat(16_384));
  });

  it.each([
    ["no content-length", {}],
    ["a content-length that lies", { "content-length": "10" }],
  ])("stops reading a body past 16 KiB with %s", async (_name, headers) => {
    const provider = recordingProvider();
    const { read, request } = streamed(1_000, headers);

    const response = await createAuth({ provider, config: authConfig() }).handler(request);

    expect(response.status).toBe(413);
    expect(read.chunks).toBe(5);
    expect(provider.handler).not.toHaveBeenCalled();
  });

  it("reads nothing of a body whose content-length is over 16 KiB", async () => {
    const provider = recordingProvider();
    const { read, request } = streamed(1_000, { "content-length": "16385" });

    const response = await createAuth({ provider, config: authConfig() }).handler(request);

    expect(response.status).toBe(413);
    expect(read.chunks).toBe(0);
    expect(provider.handler).not.toHaveBeenCalled();
  });

  it("answers 404, not 413, to a large body for a route that is not served", async () => {
    const { request } = streamed(1_000);
    const response = await auth().handler(
      new Request(`${BASE_URL}/api/auth/change-password`, request),
    );
    expect(response.status).toBe(404);
  });

  it("serves a magic link's verification", async () => {
    await h.provider.users.add("route@example.com");
    const before = countSinkLines(h.sink);
    expect(
      await h.provider.signIn.magicLink("route@example.com", "/things", "/sign-in?next=%2Fthings"),
    ).toEqual({ ok: true });
    const link = await waitForLink(h.sink, before, 2_000);

    const response = await auth().handler(new Request(link));
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe(`${BASE_URL}/things`);
    expect(sessionCookie(response)).toBeDefined();
  });

  // Where Next sends every `/api/auth/*` request of an app that sets `trailingSlash`.
  it("serves a magic link's verification at the path with a trailing slash", async () => {
    await h.provider.users.add("slash@example.com");
    const before = countSinkLines(h.sink);
    expect(
      await h.provider.signIn.magicLink("slash@example.com", "/things", "/sign-in?next=%2Fthings"),
    ).toEqual({ ok: true });
    const link = new URL(await waitForLink(h.sink, before, 2_000));
    link.pathname += "/";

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
    const auth = createAuth({ provider: h.provider, config: authConfig() });
    expect((await auth.getSession(headersWith(userCookie)))?.user.email).toBe("member@example.com");
    expect(await auth.getSession(new Headers())).toBeNull();
  });

  it("getSession with no argument reads the request's headers", async () => {
    const auth = createAuth({ provider: h.provider, config: authConfig() });
    const session = await asAction(() => auth.getSession(), { cookie: userCookie });
    expect(session?.user).toMatchObject({ email: "member@example.com", role: "user" });
    expect(await asAction(() => auth.getSession(), {})).toBeNull();
  });

  it("requireSession returns the session, or redirects to sign-in with a safe next", async () => {
    const auth = createAuth({ provider: h.provider, config: authConfig() });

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
    const auth = createAuth({ provider: h.provider, config: authConfig() });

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
    const auth = createAuth({ provider: h.provider, config: authConfig() });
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
      await expect(
        asAction(() => createAuth({ provider, config: authConfig() }).signOut(), {}),
      ).resolves.toBeUndefined();
      expect(error).toHaveBeenCalledWith("[auth] sign-out failed", { message: "db down" });
    } finally {
      error.mockRestore();
    }
  });
});

describe("config", () => {
  it("is refused when it is missing, saying what to pass", () => {
    // An app that passes 0.16's `assume` alone: the `stack` CLI loads its auth object without a typecheck.
    const options = { provider: recordingProvider(), assume: authConfig().assume };
    // @ts-expect-error config is required
    expect(() => createAuth(options)).toThrow(
      "createAuth needs its config: pass `config: authConfig`, imported from src/stack/settings.ts, which `stack sync` writes",
    );
  });
});

describe("users", () => {
  it("is the provider's user management", () => {
    const provider = recordingProvider();
    expect(createAuth({ provider, config: authConfig() }).users).toBe(provider.users);
  });
});

describe("signUp", () => {
  it("says sign-up is closed and never paused for a provider without it", async () => {
    const auth = createAuth({ provider: recordingProvider(), config: authConfig() });
    expect(auth.signUp.open).toBe(false);
    expect(await auth.signUp.paused()).toBe(false);
  });

  it("says open, and paused as the provider does", async () => {
    const paused = vi.fn(async () => true);
    const provider = { ...recordingProvider(), signUp: { paused } };
    const auth = createAuth({ provider, config: authConfig() });
    expect(auth.signUp.open).toBe(true);
    expect(await auth.signUp.paused()).toBe(true);
    paused.mockResolvedValueOnce(false);
    expect(await auth.signUp.paused()).toBe(false);
  });

  it("answers not paused, and logs, when the provider cannot read the count", async () => {
    const provider = {
      ...recordingProvider(),
      signUp: { paused: vi.fn(async () => Promise.reject(new Error("no such table"))) },
    };
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const auth = createAuth({ provider, config: authConfig() });
      expect(await auth.signUp.paused()).toBe(false);
      expect(error).toHaveBeenCalledWith("[auth] reading whether sign-up is paused failed", {
        message: "no such table",
      });
    } finally {
      error.mockRestore();
    }
  });
});
