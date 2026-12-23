import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  type AssumeConfig,
  type CreateAuthOptions,
  createAuth,
  DEFAULT_ASSUME,
  ReadOnlySessionError,
} from "../src/index.ts";
import type { AuthProvider } from "../src/types.ts";
import {
  type AuthHarness,
  authConfig,
  BASE_URL,
  fixtureTables,
  headersWith,
  sessionCookie,
  signInByMagicLink,
  startAuth,
} from "./helpers/auth.ts";
import { inServerAction, thrownBy } from "./helpers/server-action.ts";

/**
 * `createAuth`'s effective session over the Better Auth provider and a throwaway database: viewing as a user, impersonating in either mode, what is refused while acting, and signing in without mail.
 */

let h: AuthHarness;

beforeAll(async () => {
  h = await startAuth();
  // Another admin, so demoting one in a test never leaves the database without one.
  await h.provider.users.add("keeper@example.com", "admin");
});

afterAll(async () => {
  await h.stop();
});

let counter = 0;
const freshEmail = (name: string) => `${name}-${++counter}@example.com`;

const LOCAL_DATABASE = "postgres://127.0.0.1:5432/app";
const SECRET = "a-preview-sign-in-secret-of-forty-characters";

/** The settings with `impersonate` replaced in every environment. */
const impersonating = (mode: false | "see" | "act"): AssumeConfig => ({
  ...DEFAULT_ASSUME,
  impersonate: { production: mode, preview: mode, development: mode },
});

const authOf = (opts: Partial<CreateAuthOptions> = {}) =>
  createAuth({ provider: h.provider, config: authConfig(), env: {}, ...opts });

const asAction = <T>(fn: () => Promise<T>, headers: HeadersInit = {}) =>
  inServerAction(headers, fn).then(({ result }) => result);

/** A new admin and a new user, the admin signed in. */
async function adminAndTarget(provider: AuthProvider = h.provider) {
  const admin = await provider.users.add(freshEmail("admin"), "admin");
  const target = await provider.users.add(freshEmail("target"));
  const cookie = await signInByMagicLink(provider, h.sink, admin.email);
  const raw = await provider.getSession(headersWith(cookie));
  if (!raw) throw new Error("no session after sign-in");
  return { admin, target, cookie, sessionId: raw.id };
}

const eventsOf = (sessionId: string) =>
  h.database.db
    .select()
    .from(fixtureTables.assumeEvent)
    .where(eq(fixtureTables.assumeEvent.sessionId, sessionId));

const sessionRow = async (sessionId: string) => {
  const [row] = await h.database.db
    .select()
    .from(fixtureTables.session)
    .where(eq(fixtureTables.session.id, sessionId));
  return row;
};

describe("starting and stopping", () => {
  it("impersonates a user", async () => {
    const auth = authOf();
    const { admin, target, cookie, sessionId } = await adminAndTarget();

    expect(await asAction(() => auth.assume.impersonate(target.email), { cookie })).toEqual({
      ok: true,
    });

    const session = await auth.getSession(headersWith(cookie));
    expect(session?.user).toEqual(target);
    expect(session?.acting).toEqual({ mode: "act", realUser: admin, impersonating: target });
    // The provider's raw fields stay inside `createAuth`.
    expect(session).not.toHaveProperty("id");
    expect(session).not.toHaveProperty("impersonatingUserId");
    expect(session).not.toHaveProperty("viewAsUser");

    const events = await eventsOf(sessionId);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      actorUserId: admin.id,
      targetUserId: target.id,
      kind: "impersonate",
      mode: "act",
      environment: "development",
      endedAt: null,
    });

    expect(await asAction(() => auth.assume.options(), { cookie })).toEqual({
      impersonate: "act",
      viewAsUser: true,
      acting: { mode: "act", realUser: admin, impersonating: target },
    });
  });

  it("views as a user", async () => {
    const auth = authOf();
    const { admin, cookie, sessionId } = await adminAndTarget();

    expect(await asAction(() => auth.assume.viewAsUser(), { cookie })).toEqual({ ok: true });

    const session = await auth.getSession(headersWith(cookie));
    expect(session?.user).toEqual({ ...admin, role: "user" });
    expect(session?.acting).toEqual({ mode: "view_as_user", realUser: admin });
    expect(await asAction(() => thrownBy(() => auth.requireAdmin()), { cookie })).toBe("http:404");
    expect(await eventsOf(sessionId)).toMatchObject([
      { kind: "view_as_user", mode: "view_as_user", targetUserId: null, endedAt: null },
    ]);
  });

  it("starting one ends the other, and stop goes back to the real user", async () => {
    const auth = authOf();
    const { admin, target, cookie, sessionId } = await adminAndTarget();

    await asAction(() => auth.assume.viewAsUser(), { cookie });
    await asAction(() => auth.assume.impersonate(target.email), { cookie });
    expect((await auth.getSession(headersWith(cookie)))?.acting?.mode).toBe("act");
    expect(await sessionRow(sessionId)).toMatchObject({
      impersonatingUserId: target.id,
      viewAsUser: false,
    });

    await asAction(() => auth.assume.stop(), { cookie });
    const session = await auth.getSession(headersWith(cookie));
    expect(session?.user).toEqual(admin);
    expect(session?.acting).toBeUndefined();
    const events = await eventsOf(sessionId);
    expect(events).toHaveLength(2);
    for (const event of events) expect(event.endedAt).toBeInstanceOf(Date);
  });

  it("leaves the session not acting when the record cannot be written", async () => {
    const failing: AuthProvider = {
      ...h.provider,
      assume: {
        ...h.provider.assume,
        record: async () => {
          throw new Error("the record failed");
        },
      },
    };
    const auth = authOf();
    const failingAuth = authOf({ provider: failing });
    const { target, cookie, sessionId } = await adminAndTarget();

    await expect(
      asAction(() => failingAuth.assume.impersonate(target.email), { cookie }),
    ).rejects.toThrow("the record failed");
    expect(await sessionRow(sessionId)).toMatchObject({
      impersonatingUserId: null,
      viewAsUser: false,
    });

    // From acting already: the earlier mode ends with its record.
    await asAction(() => auth.assume.viewAsUser(), { cookie });
    await expect(
      asAction(() => failingAuth.assume.impersonate(target.email), { cookie }),
    ).rejects.toThrow("the record failed");
    expect(await sessionRow(sessionId)).toMatchObject({
      impersonatingUserId: null,
      viewAsUser: false,
    });
    expect((await auth.getSession(headersWith(cookie)))?.acting).toBeUndefined();
    for (const event of await eventsOf(sessionId)) expect(event.endedAt).toBeInstanceOf(Date);
  });

  // Stop clears acting first, then ends the records: a failure leaves at worst an open record after acting stopped, never a session still acting with its record closed.
  it("leaves the records open when stop cannot clear the acting state", async () => {
    const failing: AuthProvider = {
      ...h.provider,
      assume: {
        ...h.provider.assume,
        setState: async () => {
          throw new Error("the state failed");
        },
      },
    };
    const auth = authOf();
    const { target, cookie, sessionId } = await adminAndTarget();
    await asAction(() => auth.assume.impersonate(target.email), { cookie });

    await expect(
      asAction(() => authOf({ provider: failing }).assume.stop(), { cookie }),
    ).rejects.toThrow("the state failed");
    expect((await auth.getSession(headersWith(cookie)))?.acting?.mode).toBe("act");
    expect(await eventsOf(sessionId)).toMatchObject([{ kind: "impersonate", endedAt: null }]);
  });

  it("leaves the session not acting when stop cannot end the records", async () => {
    const failing: AuthProvider = {
      ...h.provider,
      assume: {
        ...h.provider.assume,
        endRecords: async () => {
          throw new Error("the records failed");
        },
      },
    };
    const auth = authOf();
    const { target, cookie, sessionId } = await adminAndTarget();
    await asAction(() => auth.assume.impersonate(target.email), { cookie });

    await expect(
      asAction(() => authOf({ provider: failing }).assume.stop(), { cookie }),
    ).rejects.toThrow("the records failed");
    expect(await sessionRow(sessionId)).toMatchObject({
      impersonatingUserId: null,
      viewAsUser: false,
    });
    expect((await auth.getSession(headersWith(cookie)))?.acting).toBeUndefined();
  });

  it("refuses a non-admin", async () => {
    const auth = authOf();
    const user = await h.provider.users.add(freshEmail("user"));
    const other = await h.provider.users.add(freshEmail("other"));
    const cookie = await signInByMagicLink(h.provider, h.sink, user.email);

    expect(await asAction(() => auth.assume.impersonate(other.email), { cookie })).toEqual({
      ok: false,
      code: "not_allowed",
    });
    expect(await asAction(() => auth.assume.viewAsUser(), { cookie })).toEqual({
      ok: false,
      code: "not_allowed",
    });
    expect(await asAction(() => auth.assume.options(), { cookie })).toEqual({
      impersonate: false,
      viewAsUser: false,
      acting: null,
    });
    expect(await asAction(() => auth.assume.impersonate(other.email), {})).toEqual({
      ok: false,
      code: "not_allowed",
    });
  });

  it("refuses what the configuration turns off", async () => {
    const auth = authOf({
      config: authConfig({
        assume: {
          ...impersonating(false),
          viewAsUser: { production: false, preview: false, development: false },
        },
      }),
    });
    const { target, cookie } = await adminAndTarget();

    expect(await asAction(() => auth.assume.impersonate(target.email), { cookie })).toEqual({
      ok: false,
      code: "not_allowed",
    });
    expect(await asAction(() => auth.assume.viewAsUser(), { cookie })).toEqual({
      ok: false,
      code: "not_allowed",
    });
  });

  it("refuses impersonating oneself", async () => {
    const auth = authOf();
    const { admin, cookie } = await adminAndTarget();
    expect(
      await asAction(() => auth.assume.impersonate(admin.email.toUpperCase()), { cookie }),
    ).toEqual({ ok: false, code: "self" });
  });

  it("refuses an unknown email", async () => {
    const auth = authOf();
    const { cookie } = await adminAndTarget();
    expect(await asAction(() => auth.assume.impersonate("nobody@example.com"), { cookie })).toEqual(
      { ok: false, code: "unknown_user" },
    );
  });
});

describe("the real user decides", () => {
  it("stops acting for an admin who is no longer one", async () => {
    const auth = authOf();
    const { admin, target, cookie } = await adminAndTarget();
    await asAction(() => auth.assume.impersonate(target.email), { cookie });

    await h.provider.users.setRole(admin.id, "user");

    const session = await auth.getSession(headersWith(cookie));
    expect(session?.user).toEqual({ ...admin, role: "user" });
    expect(session?.acting).toBeUndefined();
    expect(await asAction(() => auth.assume.options(), { cookie })).toEqual({
      impersonate: false,
      viewAsUser: false,
      acting: null,
    });
    expect(await asAction(() => auth.assume.impersonate(target.email), { cookie })).toEqual({
      ok: false,
      code: "not_allowed",
    });
  });

  it("ends an impersonation whose target is gone", async () => {
    const auth = authOf();
    const { admin, target, cookie } = await adminAndTarget();
    await asAction(() => auth.assume.impersonate(target.email), { cookie });

    await h.provider.users.remove(target.id);

    const session = await auth.getSession(headersWith(cookie));
    expect(session?.user).toEqual(admin);
    expect(session?.acting).toBeUndefined();
  });

  it("ignores a mode the configuration no longer allows", async () => {
    const env = { VERCEL_ENV: "preview" };
    const { admin, target, cookie, sessionId } = await adminAndTarget();
    await asAction(() => authOf({ env }).assume.impersonate(target.email), { cookie });

    const changed = authOf({
      env,
      config: authConfig({
        assume: {
          ...DEFAULT_ASSUME,
          impersonate: { ...DEFAULT_ASSUME.impersonate, preview: false },
        },
      }),
    });

    const session = await changed.getSession(headersWith(cookie));
    expect(session?.user).toEqual(admin);
    expect(session?.acting).toBeUndefined();
    expect((await sessionRow(sessionId)).impersonatingUserId).toBe(target.id);
  });
});

describe("seeing only", () => {
  const seeing = () => authOf({ config: authConfig({ assume: impersonating("see") }) });

  // `apiHandler` tells it by its name, since the core does not import this package.
  it("names ReadOnlySessionError for apiHandler", () => {
    const error = new ReadOnlySessionError();
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe("ReadOnlySessionError");
  });

  it("throws ReadOnlySessionError in a see-only server action", async () => {
    const auth = seeing();
    const { target, cookie } = await adminAndTarget();
    await asAction(() => auth.assume.impersonate(target.email), { cookie });

    const inAction = { cookie, "next-action": "a1b2c3" };
    await expect(asAction(() => auth.getSession(), inAction)).rejects.toBeInstanceOf(
      ReadOnlySessionError,
    );
    await expect(asAction(() => auth.requireSession(), inAction)).rejects.toBeInstanceOf(
      ReadOnlySessionError,
    );

    const session = await asAction(() => auth.getSession(), { cookie });
    expect(session?.acting?.mode).toBe("see");
    expect(session?.user).toEqual(target);
  });

  // Next runs a server action from a plain form post too (progressive enhancement), with no `next-action` header.
  it.each([
    "multipart/form-data; boundary=----x",
    "Multipart/Form-Data; boundary=----x",
    "application/x-www-form-urlencoded",
  ])("throws ReadOnlySessionError for a form post of %s while seeing only", async (type) => {
    const auth = seeing();
    const { target, cookie } = await adminAndTarget();
    await asAction(() => auth.assume.impersonate(target.email), { cookie });

    await expect(
      asAction(() => auth.getSession(), { cookie, "content-type": type }),
    ).rejects.toBeInstanceOf(ReadOnlySessionError);
    await expect(
      auth.getSession(new Headers({ cookie, "content-type": type })),
    ).rejects.toBeInstanceOf(ReadOnlySessionError);
  });

  // A route handler that writes on a JSON POST reads the session from the request's headers: any body counts as a write.
  it.each<[string, Record<string, string>]>([
    ["a JSON post", { "content-type": "application/json", "content-length": "2" }],
    ["a JSON post with no length", { "content-type": "application/json" }],
    ["a body with a length and no type", { "content-length": "12" }],
    ["a chunked body", { "transfer-encoding": "chunked" }],
  ])("throws ReadOnlySessionError for %s while seeing only", async (_, body) => {
    const auth = seeing();
    const { target, cookie } = await adminAndTarget();
    await asAction(() => auth.assume.impersonate(target.email), { cookie });

    await expect(auth.getSession(new Headers({ cookie, ...body }))).rejects.toBeInstanceOf(
      ReadOnlySessionError,
    );
    await expect(asAction(() => auth.requireSession(), { cookie, ...body })).rejects.toBeInstanceOf(
      ReadOnlySessionError,
    );
  });

  // A page render, an RSC fetch and a route handler's GET carry no body headers.
  it.each<[string, Record<string, string>]>([
    ["a page render", { accept: "text/html" }],
    ["an RSC fetch", { rsc: "1", "next-router-state-tree": "%5B%5D", "next-url": "/things" }],
    ["a GET with an empty length", { "content-length": "0" }],
    ["a GET with an empty type", { "content-type": "" }],
  ])("reads a see-only session in %s", async (_, request) => {
    const auth = seeing();
    const { target, cookie } = await adminAndTarget();
    await asAction(() => auth.assume.impersonate(target.email), { cookie });

    expect((await auth.getSession(new Headers({ cookie, ...request })))?.user).toEqual(target);
    expect((await asAction(() => auth.getSession(), { cookie, ...request }))?.user).toEqual(target);
  });

  // A route handler given the `Request` is judged by its method too, so a body-less write is caught.
  it.each(["DELETE", "POST", "PUT", "PATCH"])(
    "throws ReadOnlySessionError for a body-less %s Request while seeing only",
    async (method) => {
      const auth = seeing();
      const { target, cookie } = await adminAndTarget();
      await asAction(() => auth.assume.impersonate(target.email), { cookie });

      const request = new Request("http://localhost/api/things/1", { method, headers: { cookie } });
      await expect(auth.getSession(request)).rejects.toBeInstanceOf(ReadOnlySessionError);
    },
  );

  it.each(["GET", "HEAD"])("reads a see-only session in a %s Request", async (method) => {
    const auth = seeing();
    const { target, cookie } = await adminAndTarget();
    await asAction(() => auth.assume.impersonate(target.email), { cookie });

    const request = new Request("http://localhost/api/things", { method, headers: { cookie } });
    expect((await auth.getSession(request))?.user).toEqual(target);
  });

  it("reads a body-less DELETE Request in act", async () => {
    const act = authOf();
    const { target, cookie } = await adminAndTarget();
    await asAction(() => act.assume.impersonate(target.email), { cookie });

    const request = new Request("http://localhost/api/things/1", {
      method: "DELETE",
      headers: { cookie },
    });
    expect((await act.getSession(request))?.user).toEqual(target);
  });

  it("reads a session with a body in act, and an admin's own", async () => {
    const act = authOf();
    const { admin, target, cookie } = await adminAndTarget();
    const body = { "content-type": "application/json", "content-length": "2" };
    expect((await act.getSession(new Headers({ cookie, ...body })))?.user).toEqual(admin);

    await asAction(() => act.assume.impersonate(target.email), { cookie });
    expect((await act.getSession(new Headers({ cookie, ...body })))?.user).toEqual(target);
    expect((await act.getSession(new Headers({ cookie, "next-action": "a1" })))?.user).toEqual(
      target,
    );
  });

  it("lets an acting session's actions run in act", async () => {
    const auth = authOf();
    const { target, cookie } = await adminAndTarget();
    await asAction(() => auth.assume.impersonate(target.email), { cookie });
    const session = await asAction(() => auth.getSession(), { cookie, "next-action": "a1b2c3" });
    expect(session?.user).toEqual(target);
  });

  it("stop works while seeing only", async () => {
    const auth = seeing();
    const { admin, target, cookie, sessionId } = await adminAndTarget();
    await asAction(() => auth.assume.impersonate(target.email), { cookie });

    const inAction = { cookie, "next-action": "a1b2c3" };
    expect((await asAction(() => auth.assume.options(), inAction)).acting?.mode).toBe("see");
    await asAction(() => auth.assume.stop(), inAction);

    expect((await asAction(() => auth.getSession(), inAction))?.user).toEqual(admin);
    const [event] = await eventsOf(sessionId);
    expect(event.endedAt).toBeInstanceOf(Date);
  });
});

describe("while acting", () => {
  it("blocks Better Auth routes while acting", async () => {
    const auth = authOf();
    const { admin, target, cookie } = await adminAndTarget();
    await asAction(() => auth.assume.impersonate(target.email), { cookie });

    // With and without the trailing slash an app may have Next add.
    for (const slash of ["", "/"]) {
      const update = await auth.handler(
        new Request(`${BASE_URL}/api/auth/update-user${slash}`, {
          method: "POST",
          headers: { "content-type": "application/json", origin: BASE_URL, cookie },
          body: JSON.stringify({ name: "Changed" }),
        }),
      );
      expect(update.status, slash).toBe(404);
      expect((await h.provider.assume.userById(admin.id))?.name).toBe(admin.name);

      const read = await auth.handler(
        new Request(`${BASE_URL}/api/auth/get-session${slash}`, { headers: { cookie } }),
      );
      expect(read.status, slash).toBe(200);
    }
  });

  it("serves sign-out while acting", async () => {
    const auth = authOf();
    const { target, cookie } = await adminAndTarget();
    await asAction(() => auth.assume.impersonate(target.email), { cookie });

    const signOut = await auth.handler(
      new Request(`${BASE_URL}/api/auth/sign-out`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: BASE_URL, cookie },
        body: "{}",
      }),
    );
    expect(signOut.status).toBe(200);
    expect(await auth.getSession(headersWith(cookie))).toBeNull();
  });

  it("serves Better Auth routes to a session that is not acting", async () => {
    const auth = authOf();
    const { cookie } = await adminAndTarget();
    const update = await auth.handler(
      new Request(`${BASE_URL}/api/auth/update-user`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: BASE_URL, cookie },
        body: JSON.stringify({ name: "Changed" }),
      }),
    );
    expect(update.status).toBe(200);
  });

  it("password while acting", async () => {
    const provider = h.build({
      emailAndPassword: { minPasswordLength: 12, maxPasswordLength: 64 },
    });
    const auth = createAuth({ provider, config: authConfig(), env: {} });
    const { target, cookie } = await adminAndTarget(provider);
    expect(
      await asAction(() => auth.password.set({ newPassword: "correct horse battery staple" }), {
        cookie,
      }),
    ).toEqual({ ok: true, outcome: "set" });
    expect(await asAction(() => auth.password.has(), { cookie })).toBe(true);

    await asAction(() => auth.assume.impersonate(target.email), { cookie });

    expect(await asAction(() => auth.password.has(), { cookie })).toBe(false);
    expect(
      await asAction(() => auth.password.set({ newPassword: "another horse battery staple" }), {
        cookie,
      }),
    ).toEqual({ ok: false, code: "unavailable" });
  });

  it("signing out ends the records", async () => {
    const auth = authOf();
    const { target, cookie, sessionId } = await adminAndTarget();
    await asAction(() => auth.assume.impersonate(target.email), { cookie });

    await asAction(() => auth.signOut(), { cookie });

    expect(await auth.getSession(headersWith(cookie))).toBeNull();
    const [event] = await eventsOf(sessionId);
    expect(event.endedAt).toBeInstanceOf(Date);
  });
});

describe("signing in without mail", () => {
  const signInEvents = (userId: string) =>
    h.database.db
      .select()
      .from(fixtureTables.assumeEvent)
      .where(eq(fixtureTables.assumeEvent.targetUserId, userId));

  it("signs in without mail in development", async () => {
    const auth = authOf({ env: { DATABASE_URL: LOCAL_DATABASE } });
    const user = await h.provider.users.add(freshEmail("dev"));
    expect(auth.withoutMail()).toBe("open");

    const result = await auth.signInWithoutMail({
      email: user.email,
      next: "//evil.com",
      clientAddress: "198.51.100.9",
    });
    if (!result.ok || !result.redirect) throw new Error(`refused: ${JSON.stringify(result)}`);

    const response = await auth.handler(new Request(result.redirect));
    expect(response.headers.get("location")).toBe(`${BASE_URL}/`);
    const cookie = sessionCookie(response);
    if (!cookie) throw new Error("the link set no session cookie");
    expect((await auth.getSession(headersWith(cookie)))?.user).toEqual(user);

    expect(await signInEvents(user.id)).toMatchObject([
      {
        sessionId: null,
        actorUserId: null,
        kind: "sign_in_without_mail",
        mode: null,
        environment: "development",
        clientAddress: "198.51.100.9",
      },
    ]);
  });

  it("refuses an unknown email", async () => {
    const auth = authOf({ env: { DATABASE_URL: LOCAL_DATABASE } });
    expect(await auth.signInWithoutMail({ email: "nobody@example.com" })).toEqual({
      ok: false,
      code: "refused",
    });
  });

  it("refuses without mail in production", async () => {
    const auth = authOf({ env: { VERCEL_ENV: "production", DATABASE_URL: LOCAL_DATABASE } });
    const user = await h.provider.users.add(freshEmail("prod"));
    expect(auth.withoutMail()).toBe(false);
    expect(await auth.signInWithoutMail({ email: user.email })).toEqual({
      ok: false,
      code: "unavailable",
    });
    expect(await signInEvents(user.id)).toEqual([]);
  });

  it("needs the secret on a preview", async () => {
    const auth = authOf({
      env: { VERCEL_ENV: "preview", DATABASE_URL: LOCAL_DATABASE, PREVIEW_SIGN_IN_SECRET: SECRET },
    });
    const user = await h.provider.users.add(freshEmail("preview"));
    expect(auth.withoutMail()).toBe("secret");

    for (const secret of [undefined, "", "wrong", `${SECRET}x`, SECRET.slice(0, -1)]) {
      expect(await auth.signInWithoutMail({ email: user.email, secret }), String(secret)).toEqual({
        ok: false,
        code: "refused",
      });
    }
    expect(await signInEvents(user.id)).toEqual([]);

    const result = await auth.signInWithoutMail({ email: user.email, secret: SECRET });
    expect(result).toMatchObject({ ok: true, redirect: expect.stringContaining(BASE_URL) });
  });
});
