import { describe, expect, it, vi } from "vitest";
import { type AssumeConfig, createAuth, DEFAULT_ASSUME } from "../src/index.ts";
import type { AppUser, AuthProvider, ProviderSession, Role, Session } from "../src/types.ts";
import { authConfig } from "./helpers/auth.ts";

const GET = { method: "GET" };
const POST = { method: "POST" };

const TARGET: AppUser = {
  id: "u2",
  email: "sam@example.com",
  name: null,
  role: "user",
  createdAt: new Date(),
};

const as = (role: Role): ProviderSession => ({
  id: "s1",
  impersonatingUserId: null,
  viewAsUser: false,
  user: { id: "u1", email: "pat@example.com", name: null, role, createdAt: new Date() },
  createdAt: new Date(),
  expiresAt: new Date(Date.now() + 60_000),
});

/** The session `createAuth` makes of `raw` when it is not acting: the provider's own fields left out. */
const effective = (raw: ProviderSession): Session => ({
  user: raw.user,
  createdAt: raw.createdAt,
  expiresAt: raw.expiresAt,
});

/** `createAuth` over a provider whose only live parts are a session read answering `session` and a lookup that knows `TARGET`. */
function authWith(session: ProviderSession | null, assume: AssumeConfig = DEFAULT_ASSUME) {
  const getSession = vi.fn(async (_headers: Headers) => session);
  const unused = vi.fn();
  const userById = vi.fn(async (id: string) => (id === TARGET.id ? TARGET : null));
  const provider: AuthProvider = {
    handler: unused,
    getSession,
    signIn: { magicLink: unused, oauth: unused, linkWithoutMail: unused },
    signOut: unused,
    users: { add: unused, remove: unused, setRole: unused, list: unused },
    assume: {
      setState: unused,
      userById,
      userByEmail: unused,
      record: unused,
      endRecords: unused,
    },
  };
  return { auth: createAuth({ provider, config: authConfig({ assume }), env: {} }), getSession };
}

const headers = () => new Headers({ cookie: "session=abc" });

describe("auth.gate", () => {
  it("answers 401 without a session", async () => {
    const { auth } = authWith(null);
    expect(await auth.gate()(headers(), GET)).toEqual({ ok: false, status: 401 });
    expect(await auth.gate({ admin: true })(headers(), GET)).toEqual({ ok: false, status: 401 });
  });

  it("answers 404 to a user on an admin gate, never 403", async () => {
    const { auth } = authWith(as("user"));
    expect(await auth.gate({ admin: true })(headers(), GET)).toEqual({ ok: false, status: 404 });
  });

  it("lets an admin through an admin gate, the session as the principal", async () => {
    const session = as("admin");
    const { auth } = authWith(session);
    expect(await auth.gate({ admin: true })(headers(), GET)).toEqual({
      ok: true,
      principal: effective(session),
    });
  });

  it("lets any signed-in user through without admin", async () => {
    const session = as("user");
    const { auth } = authWith(session);
    expect(await auth.gate()(headers(), GET)).toEqual({ ok: true, principal: effective(session) });
    expect(await auth.gate({})(headers(), GET)).toEqual({
      ok: true,
      principal: effective(session),
    });
  });

  it("reads the session from the headers it is handed", async () => {
    const { auth, getSession } = authWith(as("user"));
    const given = headers();
    await auth.gate()(given, GET);
    expect(getSession).toHaveBeenCalledWith(given);
  });

  it("lets a failing session read throw, for the caller to answer as a bug", async () => {
    const { auth, getSession } = authWith(null);
    getSession.mockRejectedValueOnce(new Error("database unreachable"));
    await expect(auth.gate()(headers(), GET)).rejects.toThrow("database unreachable");
  });

  describe("a session impersonating in see", () => {
    const seeing = (): ProviderSession => ({ ...as("admin"), impersonatingUserId: TARGET.id });
    const seeOnly: AssumeConfig = {
      ...DEFAULT_ASSUME,
      impersonate: { production: "see", preview: "see", development: "see" },
    };

    it("answers 403 to a see-only session's POST", async () => {
      const { auth } = authWith(seeing(), seeOnly);
      for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
        expect(await auth.gate()(headers(), { method }), method).toEqual({
          ok: false,
          status: 403,
        });
      }
    });

    it("admits its GET", async () => {
      const raw = seeing();
      const { auth } = authWith(raw, seeOnly);
      for (const method of ["GET", "HEAD"]) {
        expect(await auth.gate()(headers(), { method }), method).toEqual({
          ok: true,
          principal: {
            user: TARGET,
            createdAt: raw.createdAt,
            expiresAt: raw.expiresAt,
            acting: { mode: "see", realUser: raw.user, impersonating: TARGET },
          },
        });
      }
    });

    it("is the impersonated user to an admin gate", async () => {
      const { auth } = authWith(seeing(), seeOnly);
      expect(await auth.gate({ admin: true })(headers(), GET)).toEqual({ ok: false, status: 404 });
    });

    it("lets an act session's POST through", async () => {
      const { auth } = authWith(seeing());
      expect(await auth.gate()(headers(), POST)).toMatchObject({ ok: true });
    });
  });
});
