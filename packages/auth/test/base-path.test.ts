import { countSinkLines, waitForLink } from "@wwchen/stack-notify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { betterAuthInstance } from "../src/better-auth/instance.ts";
import { createAuth, type StackAuth } from "../src/index.ts";
import type { AuthProvider } from "../src/types.ts";
import {
  type AuthHarness,
  authConfig,
  BASE_URL,
  headersWith,
  sessionCookie,
  startAuth,
} from "./helpers/auth.ts";
import { freshGoogle, GOOGLE, returnFromGoogle } from "./helpers/google.ts";
import { inServerAction } from "./helpers/server-action.ts";

/**
 * Sign-in in an app that sets Next's `basePath`, `trailingSlash`, both or neither. The browser asks for a path under the base, with the slash where the app sets one, and Next gives a route handler that URL without the base.
 */

let h: AuthHarness;

beforeAll(async () => {
  h = await startAuth();
});

afterAll(async () => {
  await h.stop();
});

let users = 0;
const freshEmail = () => `base-${++users}@example.com`;

describe.each([
  { basePath: "", slash: "" },
  { basePath: "", slash: "/" },
  { basePath: "/app", slash: "" },
  { basePath: "/app", slash: "/" },
  // What Next strips from `/api/api/auth/ok` leaves a path that still starts with the base.
  { basePath: "/api", slash: "/" },
])("with basePath '$basePath' and '$slash' at the end of a path", ({ basePath, slash }) => {
  const appURL = `${BASE_URL}${basePath}`;
  let provider: AuthProvider;
  let auth: StackAuth;

  beforeAll(async () => {
    provider = h.build({ baseURL: appURL, google: GOOGLE });
    auth = createAuth({ provider, config: authConfig() });
    // Better Auth turns its origin check off when it sees a test run.
    (await betterAuthInstance(provider).$context).skipOriginCheck = false;
  });

  /** The request Next gives the route when a browser asks for `address`. */
  const asNextGives = (address: string, init?: RequestInit) => {
    const url = new URL(address);
    expect(url.href.startsWith(`${appURL}/`), `${url.pathname} is under the base`).toBe(true);
    url.pathname = url.pathname.slice(basePath.length) + slash;
    return new Request(url, init);
  };

  const ask = (route: string, init?: RequestInit) =>
    auth.handler(asNextGives(`${appURL}/api/auth${route}`, init));

  const post = (cookie = "", origin = BASE_URL): RequestInit => ({
    method: "POST",
    headers: { "content-type": "application/json", origin, cookie },
    body: "{}",
  });

  /** Asks for a link as the sign-in page does, and returns the one mailed. */
  async function mailedLink(email: string): Promise<string> {
    await h.provider.users.add(email);
    const before = countSinkLines(h.sink);
    expect(await auth.requestMagicLink({ email, next: "/things?x=1" })).toEqual({ ok: true });
    return waitForLink(h.sink, before, 2_000);
  }

  it("signs in with a mailed link, and lands on the page asked for", async () => {
    const link = await mailedLink(freshEmail());
    expect(link.startsWith(`${appURL}/api/auth/magic-link/verify?`)).toBe(true);

    const response = await auth.handler(asNextGives(link));

    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe(`${appURL}/things?x=1`);
    expect(sessionCookie(response)).toBeDefined();
  });

  it("sends a link opened twice to the sign-in page", async () => {
    const link = await mailedLink(freshEmail());
    await auth.handler(asNextGives(link));

    const response = await auth.handler(asNextGives(link));

    expect(response.headers.get("location")).toBe(
      `${appURL}/sign-in?next=%2Fthings%3Fx%3D1&error=INVALID_TOKEN`,
    );
  });

  it("signs in with the link handed back without mail", async () => {
    const email = freshEmail();
    await h.provider.users.add(email);

    const link = await provider.signIn.linkWithoutMail(email, "/things", "/sign-in");
    const response = await auth.handler(asNextGives(link ?? ""));

    expect(response.headers.get("location")).toBe(`${appURL}/things`);
    expect(sessionCookie(response)).toBeDefined();
  });

  it("signs out over HTTP, for the app's own origin only", async () => {
    const opened = await auth.handler(asNextGives(await mailedLink(freshEmail())));
    const cookie = sessionCookie(opened) ?? "";

    expect((await ask("/sign-out", post(cookie, "https://evil.example"))).status).toBe(403);
    expect(await auth.getSession(headersWith(cookie))).not.toBeNull();

    expect((await ask("/sign-out", post(cookie))).status).toBe(200);
    expect(await auth.getSession(headersWith(cookie))).toBeNull();
  });

  it("answers the other routes as an app with neither does", async () => {
    expect((await ask("/ok")).status).toBe(200);
    expect((await ask("/get-session")).status).toBe(200);
    expect((await ask("/nope")).status).toBe(404);
    expect((await ask("/sign-in/email", post())).status).toBe(404);
    expect(
      (await provider.handler(asNextGives(`${appURL}/api/auth/sign-in/email`, post()))).status,
    ).toBe(404);
  });

  it("starts Google with a callback under the base, and lands on the page asked for", async () => {
    const who = freshGoogle();
    await h.provider.users.add(who.email);
    const { result, setCookies } = await inServerAction({}, () =>
      auth.startGoogleSignIn("/things"),
    );
    if (!result.ok || !result.redirect) throw new Error("no redirect");
    expect(new URL(result.redirect).searchParams.get("redirect_uri")).toBe(
      `${appURL}/api/auth/callback/google`,
    );

    const location = await returnFromGoogle(
      provider,
      who,
      result.redirect,
      setCookies,
      `/callback/google${slash}`,
    );

    expect(location.href).toBe(`${appURL}/things`);
  });
});

describe("baseURL", () => {
  it.each([
    [`${BASE_URL}/`, ""],
    [`${BASE_URL}/api/auth`, ""],
    [`${BASE_URL}/app/`, "/app"],
    [`${BASE_URL}/app/api/auth`, "/app"],
    [`${BASE_URL}/a/b`, "/a/b"],
  ])("%s serves sign-in under '%s'", async (baseURL, basePath) => {
    const provider = h.build({ baseURL });
    const email = freshEmail();
    await h.provider.users.add(email);

    const link = new URL((await provider.signIn.linkWithoutMail(email, "/", "/sign-in")) ?? "");
    expect(link.pathname).toBe(`${basePath}/api/auth/magic-link/verify`);

    const ok = await provider.handler(new Request(`${BASE_URL}/api/auth/ok`));
    expect(ok.status).toBe(200);
  });
});
