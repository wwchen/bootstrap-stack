import { createMailer } from "@wwchen/stack-notify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { betterAuthProvider } from "../src/better-auth/index.ts";
import { betterAuthInstance } from "../src/better-auth/instance.ts";
import { createAuth } from "../src/index.ts";
import { PASSWORD_ROUTES } from "../src/password-routes.ts";
import {
  type AuthHarness,
  authConfig,
  BASE_URL,
  fixtureTables,
  SECRET,
  signInByMagicLink,
  startAuth,
} from "./helpers/auth.ts";
import { inServerAction } from "./helpers/server-action.ts";

/**
 * Better Auth's password routes are never served over HTTP, with passwords on or off: the app reaches them in-process through `StackAuth`.
 */

let h: AuthHarness;

beforeAll(async () => {
  h = await startAuth();
});

afterAll(async () => {
  await h.stop();
});

const withPasswords = () =>
  betterAuthProvider({
    db: h.database.db,
    tables: fixtureTables,
    baseURL: BASE_URL,
    secret: SECRET,
    mailer: createMailer({ mode: "sink", sinkPath: h.sink }),
    emailAndPassword: { minPasswordLength: 12 },
  });

/** A concrete request path for a route, `:token` filled in. */
const concrete = (route: string) => route.replace(":token", "sometoken");

describe.each([
  ["off", () => h.build()],
  ["on", withPasswords],
])("with passwords %s", (_name, build) => {
  // `disabledPaths` matches exactly, so a path with a token in it is `createAuth`'s to refuse (next test).
  it.each(PASSWORD_ROUTES.filter((route) => !route.includes(":")))(
    "%s answers 404 over HTTP from Better Auth itself",
    async (route) => {
      const provider = build();
      for (const method of ["GET", "POST"]) {
        for (const path of [route, `${route}/`]) {
          const response = await provider.handler(
            new Request(`${BASE_URL}/api/auth${path}`, {
              method,
              headers: { "content-type": "application/json", origin: BASE_URL },
              ...(method === "POST" ? { body: "{}" } : {}),
            }),
          );
          expect(response.status, `${method} ${path}`).toBe(404);
        }
      }
    },
  );

  it("answers 404 through createAuth's handler too", async () => {
    const auth = createAuth({ provider: build(), config: authConfig() });
    for (const route of PASSWORD_ROUTES.map(concrete)) {
      for (const path of [route, `${route}/`]) {
        for (const init of [{ method: "POST", body: "{}" }, { method: "GET" }]) {
          const response = await auth.handler(new Request(`${BASE_URL}/api/auth${path}`, init));
          expect(response.status, `${init.method} ${path}`).toBe(404);
        }
      }
    }
  });
});

describe("endpoint coverage", () => {
  it("lists every Better Auth endpoint that handles a password, sign-up or email verification", () => {
    const instance = betterAuthInstance(withPasswords());
    const paths = Object.values(instance.api as Record<string, { path?: string }>)
      .map((endpoint) => endpoint.path)
      .filter((path): path is string => typeof path === "string");
    expect(paths.length).toBeGreaterThan(10);
    const sensitive = paths.filter((path) =>
      /password|sign-up|sign-in\/email|verify-email/.test(path),
    );
    expect(sensitive.length).toBeGreaterThan(0);
    for (const path of sensitive) expect(PASSWORD_ROUTES, path).toContain(path);
  });
});

describe("in-process calls", () => {
  it("signInWithPassword still works with the routes disabled", async () => {
    const provider = withPasswords();
    await provider.users.add("routes@example.com");
    const cookie = await signInByMagicLink(provider, h.sink, "routes@example.com");
    await betterAuthInstance(provider).api.setPassword({
      body: { newPassword: "correct horse battery staple" },
      headers: new Headers({ cookie }),
    });
    const auth = createAuth({ provider, config: authConfig() });
    const { result } = await inServerAction(new Headers(), () =>
      auth.signInWithPassword({
        email: "routes@example.com",
        password: "correct horse battery staple",
      }),
    );
    expect(result).toEqual({ ok: true });
  });
});
