import type { EnvSource } from "@wwchen/stack/env";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createAuth, DEFAULT_ASSUME, type StackAuth } from "../src/index.ts";
import {
  type AuthHarness,
  BASE_URL,
  headersWith,
  sessionCookie,
  startAuth,
} from "./helpers/auth.ts";

/**
 * The owned route `POST /api/auth/without-mail`, as `stack sync` writes it into an app, over the Better Auth provider and a throwaway database: the app's `@/lib/auth` and `@/lib/env` are this test's.
 */

const app = vi.hoisted(() => ({ auth: undefined as unknown, env: { TRUSTED_PROXY_HOPS: 0 } }));
vi.mock("@/lib/auth", () => ({
  get auth() {
    return app.auth;
  },
}));
vi.mock("@/lib/env", () => ({ env: app.env }));

const ROUTE = new URL("../files/src/app/api/auth/without-mail/route.ts", import.meta.url).href;
/** The route module. A path tsc does not follow: the module imports the app's `@/` paths, which only an app resolves. */
const route = (): Promise<{ POST(request: Request): Promise<Response> }> => import(ROUTE);

const LOCAL_DATABASE = "postgres://127.0.0.1:5432/app";
const SECRET = "a-preview-sign-in-secret-of-forty-characters";

let h: AuthHarness;
let counter = 0;

beforeAll(async () => {
  h = await startAuth();
});

afterAll(async () => {
  await h.stop();
});

/** The route's app, with an auth object reading `env`. */
function appWith(env: EnvSource): StackAuth {
  const auth = createAuth({ provider: h.provider, assume: DEFAULT_ASSUME, env });
  app.auth = auth;
  return auth;
}

const post = async (body: unknown, headers: Record<string, string> = {}) =>
  (await route()).POST(
    new Request(`${BASE_URL}/api/auth/without-mail`, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );

const freshUser = () => h.provider.users.add(`route-${++counter}@example.com`);

describe("POST /api/auth/without-mail", () => {
  it("303 to the link in development", async () => {
    const auth = appWith({ DATABASE_URL: LOCAL_DATABASE });
    const user = await freshUser();
    const response = await post({ email: user.email, next: "/reports" });
    expect(response.status).toBe(303);
    const link = response.headers.get("location");
    if (!link) throw new Error("no location");
    expect(link.startsWith(BASE_URL)).toBe(true);

    const landed = await auth.handler(new Request(link));
    expect(landed.headers.get("location")).toBe(`${BASE_URL}/reports`);
    const cookie = sessionCookie(landed);
    if (!cookie) throw new Error("the link set no session cookie");
    expect((await auth.getSession(headersWith(cookie)))?.user.email).toBe(user.email);
  });

  it("keeps next on this site", async () => {
    const auth = appWith({ DATABASE_URL: LOCAL_DATABASE });
    const user = await freshUser();
    for (const next of ["https://evil.example", "//evil.example"]) {
      const response = await post({ email: user.email, next });
      expect(response.status, next).toBe(303);
      const landed = await auth.handler(new Request(response.headers.get("location") ?? ""));
      expect(landed.headers.get("location"), next).toBe(`${BASE_URL}/`);
    }
  });

  it("404 in production", async () => {
    appWith({ VERCEL_ENV: "production", DATABASE_URL: LOCAL_DATABASE });
    const user = await freshUser();
    const response = await post({ email: user.email });
    expect(response.status).toBe(404);
    expect(response.headers.get("location")).toBeNull();
  });

  it("404 for every refusal: an unknown email, a missing or wrong secret, a body that is not an email", async () => {
    appWith({ DATABASE_URL: LOCAL_DATABASE });
    expect((await post({ email: "nobody@example.com" })).status).toBe(404);
    expect((await post("not json")).status).toBe(404);
    expect((await post({ next: "/" })).status).toBe(404);
    expect((await post({ email: 42 })).status).toBe(404);

    appWith({
      VERCEL_ENV: "preview",
      DATABASE_URL: LOCAL_DATABASE,
      PREVIEW_SIGN_IN_SECRET: SECRET,
    });
    const user = await freshUser();
    expect((await post({ email: user.email })).status).toBe(404);
    expect(
      (await post({ email: user.email }, { "x-preview-sign-in-secret": "wrong" })).status,
    ).toBe(404);
    const signedIn = await post({ email: user.email }, { "x-preview-sign-in-secret": SECRET });
    expect(signedIn.status).toBe(303);
  });

  it("404 where the database may be production's", async () => {
    appWith({ DATABASE_URL: "postgres://db.example.com:5432/app" });
    const user = await freshUser();
    expect((await post({ email: user.email })).status).toBe(404);
  });
});
