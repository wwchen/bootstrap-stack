import { generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { vi } from "vitest";
import type { AuthProvider } from "../../src/types.ts";
import { BASE_URL } from "./auth.ts";

/**
 * A stand-in for Google, so Better Auth's real Google provider runs with no network. Its two outbound calls are answered here through a stubbed `fetch`: the authorization-code exchange (which returns an id token Better Auth decodes for the profile) and the signing keys (which the id-token sign-in verifies against). Any other request fails the test.
 */

export const GOOGLE_CLIENT_ID = "test-client.apps.googleusercontent.com";
export const GOOGLE = { clientId: GOOGLE_CLIENT_ID, clientSecret: "test-secret" };

const TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const CERTS_ENDPOINT = "https://www.googleapis.com/oauth2/v3/certs";

const kid = "test-key";
const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: "jwk" }), kid, alg: "RS256", use: "sig" };

export type GoogleIdentity = { email: string; sub: string; verified?: boolean };

/** A fresh address and Google subject for one test. */
export function freshGoogle(): GoogleIdentity {
  const id = randomUUID();
  return { email: `pat-${id}@example.com`, sub: `g-${id}` };
}

const b64url = (value: object | Buffer) =>
  (Buffer.isBuffer(value) ? value : Buffer.from(JSON.stringify(value))).toString("base64url");

/** An RS256 id token for `who`, signed with the key `stubGoogle` publishes. */
export function idToken(who: GoogleIdentity): string {
  const now = Math.floor(Date.now() / 1000);
  const header = b64url({ alg: "RS256", kid, typ: "JWT" });
  const payload = b64url({
    iss: "https://accounts.google.com",
    aud: GOOGLE_CLIENT_ID,
    azp: GOOGLE_CLIENT_ID,
    sub: who.sub,
    email: who.email,
    email_verified: who.verified ?? true,
    name: "Pat Example",
    iat: now,
    exp: now + 3600,
  });
  const signature = sign("sha256", Buffer.from(`${header}.${payload}`), privateKey);
  return `${header}.${payload}.${b64url(signature)}`;
}

/** Answers Google's endpoints as `who` until the returned function is called. */
export function stubGoogle(who: GoogleIdentity): () => void {
  const fetchStub = vi.fn(async (input: string | URL | Request) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith(TOKEN_ENDPOINT)) {
      return Response.json({
        access_token: "google-access-token",
        refresh_token: "google-refresh-token",
        id_token: idToken(who),
        token_type: "Bearer",
        expires_in: 3600,
      });
    }
    if (url.startsWith(CERTS_ENDPOINT)) return Response.json({ keys: [jwk] });
    throw new Error(`unexpected network call in a test: ${url}`);
  });
  vi.stubGlobal("fetch", fetchStub);
  return () => vi.unstubAllGlobals();
}

function postSocial(body: object, cookie?: string): Request {
  return new Request(`${BASE_URL}/api/auth/sign-in/social`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: BASE_URL,
      ...(cookie ? { cookie } : {}),
    },
    body: JSON.stringify(body),
  });
}

/**
 * The redirect flow through `provider`: POST /sign-in/social for Google's URL and the state cookie, then Google sending the browser back to /callback/google as `who`. Returns where Better Auth sends it.
 */
export async function redirectSignIn(
  provider: AuthProvider,
  who: GoogleIdentity,
  extra: object = {},
): Promise<URL> {
  const start = await provider.handler(
    postSocial({
      provider: "google",
      callbackURL: "/",
      errorCallbackURL: "/sign-in",
      disableRedirect: true,
      ...extra,
    }),
  );
  const { url } = (await start.json()) as { url: string };
  return returnFromGoogle(provider, who, url, start.headers.getSetCookie());
}

/**
 * The second half of the redirect flow: Google, sent the browser at `url` with the flow's `setCookies`, sends it back to `callback` as `who`. Returns where Better Auth sends it.
 */
export async function returnFromGoogle(
  provider: AuthProvider,
  who: GoogleIdentity,
  url: string,
  setCookies: readonly string[],
  callback = "/callback/google",
): Promise<URL> {
  const state = new URL(url).searchParams.get("state");
  const cookie = setCookies.map((value) => value.split(";")[0]).join("; ");

  const restore = stubGoogle(who);
  try {
    const back = await provider.handler(
      new Request(`${BASE_URL}/api/auth${callback}?code=c&state=${state}`, {
        headers: { cookie },
      }),
    );
    return new URL(back.headers.get("location") ?? "", BASE_URL);
  } finally {
    restore();
  }
}

/** Signs in through `provider` with a Google id token for `who` posted straight to /sign-in/social. */
export async function idTokenSignIn(
  provider: AuthProvider,
  who: GoogleIdentity,
  extra: object = {},
): Promise<Response> {
  const restore = stubGoogle(who);
  try {
    return await provider.handler(
      postSocial({ provider: "google", idToken: { token: idToken(who) }, ...extra }),
    );
  } finally {
    restore();
  }
}
