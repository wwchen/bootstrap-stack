import { describe, expect, it, vi } from "vitest";
import { createAuth } from "../src/index.ts";
import type { AuthProvider, ProviderSession, Role } from "../src/types.ts";

const GET = { method: "GET" };

const as = (role: Role): ProviderSession => ({
  id: "s1",
  impersonatingUserId: null,
  viewAsUser: false,
  user: { id: "u1", email: "pat@example.com", name: null, role, createdAt: new Date() },
  createdAt: new Date(),
  expiresAt: new Date(Date.now() + 60_000),
});

/** `createAuth` over a provider whose only live part is a session read answering `session`. */
function authWith(session: ProviderSession | null) {
  const getSession = vi.fn(async (_headers: Headers) => session);
  const unused = vi.fn();
  const provider: AuthProvider = {
    handler: unused,
    getSession,
    signIn: { magicLink: unused, oauth: unused, linkWithoutMail: unused },
    signOut: unused,
    users: { add: unused, remove: unused, setRole: unused, list: unused },
    assume: {
      setState: unused,
      userById: unused,
      userByEmail: unused,
      record: unused,
      endRecords: unused,
    },
  };
  return { auth: createAuth({ provider }), getSession };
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
      principal: session,
    });
  });

  it("lets any signed-in user through without admin", async () => {
    const session = as("user");
    const { auth } = authWith(session);
    expect(await auth.gate()(headers(), GET)).toEqual({ ok: true, principal: session });
    expect(await auth.gate({})(headers(), GET)).toEqual({ ok: true, principal: session });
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
});
