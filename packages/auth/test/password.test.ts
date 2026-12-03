import { createHmac } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { BetterAuthProvider } from "../src/better-auth/index.ts";
import { type CreateAuthOptions, createAuth, type StackAuth } from "../src/index.ts";
import type { RateLimitStore } from "../src/limits.ts";
import type { AuthProvider } from "../src/types.ts";
import {
  type AuthHarness,
  fixtureTables,
  headersWith,
  SECRET,
  signInByMagicLink,
  startAuth,
} from "./helpers/auth.ts";
import { inServerAction } from "./helpers/server-action.ts";

/**
 * Passwords through `StackAuth`: sign-in behind a per-address and a per-account budget, and `password.has()` / `password.set()` for the session's user. Run inside a real server-action scope, as the app's `"use server"` wrappers run them, over a Better Auth provider with `emailAndPassword` and the durable `rate_limit` table.
 */

let h: AuthHarness;

beforeAll(async () => {
  h = await startAuth();
});

afterAll(async () => {
  await h.stop();
});

const PASSWORD = "correct horse battery staple";
const OTHER_PASSWORD = "another horse battery staple";
const MINUTE = 60 * 1000;
const rateLimit = fixtureTables.rateLimit as NonNullable<typeof fixtureTables.rateLimit>;

let counter = 0;
/** A caller address no other test uses, so budgets never leak between tests. */
const freshIp = () => {
  counter += 1;
  return `198.51.${Math.floor(counter / 250)}.${(counter % 250) + 1}`;
};
/** An email no other test uses. */
const freshEmail = (name: string) => `${name}-${++counter}@example.com`;

const withPasswords = () =>
  h.build({
    emailAndPassword: { minPasswordLength: 12, maxPasswordLength: 64 },
  }) as BetterAuthProvider;

/** Budgets off unless a test turns one on. */
const authFor = (provider: AuthProvider, opts: Partial<CreateAuthOptions> = {}) =>
  createAuth({
    provider,
    rateLimitPerHour: Infinity,
    passwordRateLimitPerAccountPerHour: Infinity,
    ...opts,
  });

const asAction = <T>(fn: () => Promise<T>, headers: HeadersInit = {}) =>
  inServerAction({ "x-forwarded-for": freshIp(), ...headersObject(headers) }, fn).then(
    ({ result }) => result,
  );

const headersObject = (headers: HeadersInit) => Object.fromEntries(new Headers(headers));

/** An added user, signed in by magic link; with `password`, they set it through `password.set`. */
async function addUser(provider: BetterAuthProvider, email: string, password?: string) {
  const user = await provider.users.add(email);
  const cookie = await signInByMagicLink(provider, h.sink, email);
  if (password) {
    const auth = authFor(provider);
    const result = await asAction(() => auth.password.set({ newPassword: password }), { cookie });
    if (!result.ok) throw new Error(`password not set: ${result.code}`);
  }
  return { user, cookie };
}

const signedInAs = async (auth: StackAuth, cookie: string) =>
  (await auth.getSession(headersWith(cookie)))?.user.email ?? null;

/** Ages every session of `userId` by `ms`, as if each had been created that long ago. */
async function ageSessions(userId: string, ms: number) {
  await h.database.db
    .update(fixtureTables.session)
    .set({ createdAt: new Date(Date.now() - ms) })
    .where(eq(fixtureTables.session.userId, userId));
}

const keyOf = (bucket: string) => createHmac("sha256", SECRET).update(bucket).digest("hex");
const countOf = async (bucket: string) => {
  const rows = await h.database.db
    .select({ count: rateLimit.count })
    .from(rateLimit)
    .where(eq(rateLimit.key, keyOf(bucket)));
  return rows[0]?.count;
};

/** A provider whose password member records its calls; nothing reaches a database. */
function recordingProvider(): AuthProvider & { password: NonNullable<AuthProvider["password"]> } {
  return {
    handler: vi.fn(async () => new Response("from provider")),
    getSession: vi.fn(async () => null),
    signIn: { magicLink: vi.fn(), oauth: vi.fn() },
    signOut: vi.fn(async () => {}),
    users: { add: vi.fn(), remove: vi.fn(), setRole: vi.fn(), list: vi.fn() },
    password: {
      signIn: vi.fn(async () => "refused" as const),
      has: vi.fn(async () => false),
      set: vi.fn(async () => ({ ok: true as const, outcome: "set" as const })),
    },
  };
}

describe("signInWithPassword", () => {
  it("signs in an added user and sets the session cookie through the server action", async () => {
    const provider = withPasswords();
    const email = freshEmail("pat");
    await addUser(provider, email, PASSWORD);
    const auth = authFor(provider);

    const { result, setCookies } = await inServerAction({ "x-forwarded-for": freshIp() }, () =>
      auth.signInWithPassword({ email: ` ${email.toUpperCase()} `, password: PASSWORD }),
    );

    expect(result).toEqual({ ok: true });
    const cookie = setCookies.find((line) => /session_token=/.test(line))?.split(";")[0];
    expect(cookie).toBeDefined();
    expect(await signedInAs(auth, cookie as string)).toBe(email);
  });

  it.each([
    ["a wrong password", "wrong", true],
    ["an unknown email", "unknown", false],
    ["a user with no password", "nopassword", false],
  ])("answers refused for %s, and sets no cookie", async (_case, kind, withPassword) => {
    const provider = withPasswords();
    const email = freshEmail(kind);
    if (kind !== "unknown") await addUser(provider, email, withPassword ? PASSWORD : undefined);
    const auth = authFor(provider);

    const { result, setCookies } = await inServerAction({ "x-forwarded-for": freshIp() }, () =>
      auth.signInWithPassword({ email, password: kind === "wrong" ? OTHER_PASSWORD : PASSWORD }),
    );

    expect(result).toEqual({ ok: false, code: "refused" });
    expect(setCookies.filter((line) => /session_token=/.test(line))).toEqual([]);
  });

  it("logs the same for an unknown email as for a wrong password", async () => {
    const provider = withPasswords();
    const known = freshEmail("logged");
    await addUser(provider, known, PASSWORD);
    const auth = authFor(provider);
    const levels = ["log", "info", "warn", "error"] as const;

    /** What each console level printed during one refused attempt, timestamps removed. */
    const attemptLogs = async (email: string) => {
      const spies = levels.map((level) => vi.spyOn(console, level).mockImplementation(() => {}));
      try {
        expect(
          await asAction(() => auth.signInWithPassword({ email, password: OTHER_PASSWORD })),
        ).toEqual({ ok: false, code: "refused" });
        return spies.map((spy) =>
          spy.mock.calls.map((call) =>
            JSON.stringify(call).replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, ""),
          ),
        );
      } finally {
        for (const spy of spies) spy.mockRestore();
      }
    };

    expect(await attemptLogs(freshEmail("nobody"))).toEqual(await attemptLogs(known));
  });

  it("spends both durable buckets on every attempt, for an unknown email too", async () => {
    const auth = createAuth({ provider: withPasswords() });
    const ip = freshIp();
    const email = freshEmail("owner");

    await asAction(() => auth.signInWithPassword({ email, password: PASSWORD }), {
      "x-forwarded-for": ip,
    });

    expect(await countOf(`${ip}:/api/auth/sign-in/email`)).toBe(1);
    expect(await countOf(`account:${email}`)).toBe(1);
  });

  it("refuses with rate_limited once the client address's budget is spent", async () => {
    const auth = authFor(withPasswords(), { passwordRateLimitPerHour: 2 });
    const caller = { "x-forwarded-for": freshIp() };
    const attempt = () =>
      asAction(
        () => auth.signInWithPassword({ email: freshEmail("spray"), password: PASSWORD }),
        caller,
      );

    expect(await attempt()).toEqual({ ok: false, code: "refused" });
    expect(await attempt()).toEqual({ ok: false, code: "refused" });
    expect(await attempt()).toEqual({ ok: false, code: "rate_limited" });
    // Another caller has a budget of its own.
    expect(
      await asAction(() =>
        auth.signInWithPassword({ email: freshEmail("spray"), password: PASSWORD }),
      ),
    ).toEqual({ ok: false, code: "refused" });
  });

  it("takes the per-address limit from rateLimitPerHour when passwordRateLimitPerHour is unset", async () => {
    const auth = createAuth({
      provider: withPasswords(),
      rateLimitPerHour: 1,
      passwordRateLimitPerAccountPerHour: Infinity,
    });
    const caller = { "x-forwarded-for": freshIp() };
    const attempt = () =>
      asAction(
        () => auth.signInWithPassword({ email: freshEmail("default"), password: PASSWORD }),
        caller,
      );

    expect(await attempt()).toEqual({ ok: false, code: "refused" });
    expect(await attempt()).toEqual({ ok: false, code: "rate_limited" });
  });

  it("shares one account budget between spellings of an email, across addresses", async () => {
    const auth = authFor(withPasswords(), { passwordRateLimitPerAccountPerHour: 2 });
    const name = `owner${++counter}`;
    const attempt = (email: string) =>
      asAction(() => auth.signInWithPassword({ email, password: PASSWORD }));

    expect(await attempt(` ${name[0]?.toUpperCase()}${name.slice(1)}@Example.com `)).toEqual({
      ok: false,
      code: "refused",
    });
    expect(await attempt(`${name}@example.com`)).toEqual({ ok: false, code: "refused" });
    expect(await attempt(`${name.toUpperCase()}@EXAMPLE.COM`)).toEqual({
      ok: false,
      code: "rate_limited",
    });
  });

  it("allows ten attempts per account by default, then refuses even the right password", async () => {
    const provider = withPasswords();
    const email = freshEmail("guessed");
    await addUser(provider, email, PASSWORD);
    const auth = createAuth({ provider, rateLimitPerHour: Infinity });

    for (let i = 0; i < 10; i++) {
      expect(
        await asAction(() => auth.signInWithPassword({ email, password: OTHER_PASSWORD })),
      ).toEqual({ ok: false, code: "refused" });
    }
    expect(await asAction(() => auth.signInWithPassword({ email, password: PASSWORD }))).toEqual({
      ok: false,
      code: "rate_limited",
    });
  });

  it("spends the account budget even when the address's budget refuses", async () => {
    const auth = authFor(withPasswords(), {
      passwordRateLimitPerHour: 1,
      passwordRateLimitPerAccountPerHour: 2,
    });
    const email = freshEmail("both");
    const ip = { "x-forwarded-for": freshIp() };
    const attempt = (caller?: HeadersInit) =>
      asAction(() => auth.signInWithPassword({ email, password: PASSWORD }), caller);

    expect(await attempt(ip)).toEqual({ ok: false, code: "refused" });
    expect(await attempt(ip)).toEqual({ ok: false, code: "rate_limited" });
    // A fresh address, but the account's two attempts are spent.
    expect(await attempt()).toEqual({ ok: false, code: "rate_limited" });
  });

  it("never reaches the provider once a budget refuses", async () => {
    const provider = recordingProvider();
    const auth = createAuth({ provider, passwordRateLimitPerAccountPerHour: 1 });
    const email = "limited@example.com";

    await asAction(() => auth.signInWithPassword({ email, password: PASSWORD }));
    expect(await asAction(() => auth.signInWithPassword({ email, password: PASSWORD }))).toEqual({
      ok: false,
      code: "rate_limited",
    });
    expect(provider.password.signIn).toHaveBeenCalledTimes(1);
  });

  it("answers unavailable when the budget store fails, without reaching the provider", async () => {
    const provider = recordingProvider();
    const limiter: RateLimitStore = {
      hit: vi.fn(async () => {
        throw new Error("relation does not exist");
      }),
    };
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const auth = createAuth({ provider: { ...provider, limiter } });
      expect(
        await asAction(() => auth.signInWithPassword({ email: "a@example.com", password: "x" })),
      ).toEqual({ ok: false, code: "unavailable" });
      expect(provider.password.signIn).not.toHaveBeenCalled();
    } finally {
      error.mockRestore();
    }
  });

  it("answers unavailable when the provider fails, and logs no address", async () => {
    const provider = recordingProvider();
    vi.mocked(provider.password.signIn).mockRejectedValueOnce(new Error("db down"));
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const auth = authFor(provider);
      expect(
        await asAction(() =>
          auth.signInWithPassword({ email: "secret@example.com", password: PASSWORD }),
        ),
      ).toEqual({ ok: false, code: "unavailable" });
      expect(error).toHaveBeenCalledWith("[auth] password sign-in failed", { message: "db down" });
      expect(JSON.stringify(error.mock.calls)).not.toContain("secret@example.com");
    } finally {
      error.mockRestore();
    }
  });
});

describe("password.has", () => {
  it("is false with no session, false before a password is set and true after", async () => {
    const provider = withPasswords();
    const auth = authFor(provider);
    const { cookie } = await addUser(provider, freshEmail("has"));

    expect(await asAction(() => auth.password.has())).toBe(false);
    expect(await asAction(() => auth.password.has(), { cookie })).toBe(false);
    await asAction(() => auth.password.set({ newPassword: PASSWORD }), { cookie });
    expect(await asAction(() => auth.password.has(), { cookie })).toBe(true);
  });
});

describe("password.set", () => {
  it("answers unauthenticated with no session", async () => {
    const auth = authFor(withPasswords());
    expect(await asAction(() => auth.password.set({ newPassword: PASSWORD }))).toEqual({
      ok: false,
      code: "unauthenticated",
    });
  });

  it("sets a first password, without asking for a current one however old the session", async () => {
    const provider = withPasswords();
    const auth = authFor(provider);
    const email = freshEmail("first");
    const { user, cookie } = await addUser(provider, email);
    await ageSessions(user.id, 60 * MINUTE);

    expect(await asAction(() => auth.password.set({ newPassword: PASSWORD }), { cookie })).toEqual({
      ok: true,
      outcome: "set",
    });
    expect(await asAction(() => auth.signInWithPassword({ email, password: PASSWORD }))).toEqual({
      ok: true,
    });
  });

  it("changes the password when the current one is right", async () => {
    const provider = withPasswords();
    const auth = authFor(provider);
    const email = freshEmail("change");
    const { user, cookie } = await addUser(provider, email, PASSWORD);
    await ageSessions(user.id, 60 * MINUTE);

    expect(
      await asAction(
        () => auth.password.set({ currentPassword: PASSWORD, newPassword: OTHER_PASSWORD }),
        { cookie },
      ),
    ).toEqual({ ok: true, outcome: "changed" });
    expect(await asAction(() => auth.signInWithPassword({ email, password: PASSWORD }))).toEqual({
      ok: false,
      code: "refused",
    });
    expect(
      await asAction(() => auth.signInWithPassword({ email, password: OTHER_PASSWORD })),
    ).toEqual({ ok: true });
  });

  it("answers wrong_password when the current one is wrong, and keeps the password", async () => {
    const provider = withPasswords();
    const auth = authFor(provider);
    const email = freshEmail("wrong");
    const { cookie } = await addUser(provider, email, PASSWORD);

    expect(
      await asAction(
        () =>
          auth.password.set({ currentPassword: "not the password", newPassword: OTHER_PASSWORD }),
        { cookie },
      ),
    ).toEqual({ ok: false, code: "wrong_password" });
    expect(await asAction(() => auth.signInWithPassword({ email, password: PASSWORD }))).toEqual({
      ok: true,
    });
  });

  it("resets without the current password inside the window after any sign-in", async () => {
    const provider = withPasswords();
    const auth = authFor(provider);
    const email = freshEmail("reset");
    const { user, cookie } = await addUser(provider, email, PASSWORD);
    await ageSessions(user.id, 14 * MINUTE);

    expect(
      await asAction(() => auth.password.set({ newPassword: OTHER_PASSWORD }), { cookie }),
    ).toEqual({ ok: true, outcome: "reset" });
    expect(
      await asAction(() => auth.signInWithPassword({ email, password: OTHER_PASSWORD })),
    ).toEqual({ ok: true });
  });

  it("answers current_password_required outside the window, and keeps the password", async () => {
    const provider = withPasswords();
    const auth = authFor(provider);
    const email = freshEmail("stale");
    const { user, cookie } = await addUser(provider, email, PASSWORD);
    await ageSessions(user.id, 16 * MINUTE);

    expect(
      await asAction(() => auth.password.set({ newPassword: OTHER_PASSWORD }), { cookie }),
    ).toEqual({ ok: false, code: "current_password_required" });
    expect(await asAction(() => auth.signInWithPassword({ email, password: PASSWORD }))).toEqual({
      ok: true,
    });
  });

  it("takes the window from passwordResetWindowSeconds", async () => {
    const provider = withPasswords();
    const auth = authFor(provider, { passwordResetWindowSeconds: 60 * 60 });
    const { user, cookie } = await addUser(provider, freshEmail("window"), PASSWORD);
    await ageSessions(user.id, 30 * MINUTE);

    expect(
      await asAction(() => auth.password.set({ newPassword: OTHER_PASSWORD }), { cookie }),
    ).toEqual({ ok: true, outcome: "reset" });
  });

  it.each([
    ["too short", "short pw"],
    ["too long", "x".repeat(65)],
  ])("answers invalid_password for a new password %s", async (_case, newPassword) => {
    const provider = withPasswords();
    const auth = authFor(provider);
    const fresh = await addUser(provider, freshEmail("invalid"));
    const withPassword = await addUser(provider, freshEmail("invalid"), PASSWORD);

    expect(
      await asAction(() => auth.password.set({ newPassword }), { cookie: fresh.cookie }),
    ).toEqual({
      ok: false,
      code: "invalid_password",
    });
    expect(
      await asAction(() => auth.password.set({ currentPassword: PASSWORD, newPassword }), {
        cookie: withPassword.cookie,
      }),
    ).toEqual({ ok: false, code: "invalid_password" });
    expect(
      await asAction(() => auth.password.set({ newPassword }), { cookie: withPassword.cookie }),
    ).toEqual({
      ok: false,
      code: "invalid_password",
    });
  });

  it.each([
    ["a change", { currentPassword: PASSWORD }, "changed"],
    ["a reset", {}, "reset"],
  ])(
    "signs out every other session of the user on %s, keeping the caller's",
    async (_case, input, outcome) => {
      const provider = withPasswords();
      const auth = authFor(provider);
      const email = freshEmail("revoke");
      const { cookie } = await addUser(provider, email, PASSWORD);
      const second = await signInByMagicLink(provider, h.sink, email);
      const third = await signInByMagicLink(provider, h.sink, email);
      const bystanderEmail = freshEmail("bystander");
      const bystander = await addUser(provider, bystanderEmail);

      expect(
        await asAction(() => auth.password.set({ ...input, newPassword: OTHER_PASSWORD }), {
          cookie,
        }),
      ).toEqual({ ok: true, outcome });

      expect(await signedInAs(auth, cookie)).toBe(email);
      expect(await signedInAs(auth, second)).toBeNull();
      expect(await signedInAs(auth, third)).toBeNull();
      expect(await signedInAs(auth, bystander.cookie)).toBe(bystanderEmail);
    },
  );

  it("keeps other sessions when setting a first password", async () => {
    const provider = withPasswords();
    const auth = authFor(provider);
    const email = freshEmail("keep");
    const { cookie } = await addUser(provider, email);
    const second = await signInByMagicLink(provider, h.sink, email);

    expect(await asAction(() => auth.password.set({ newPassword: PASSWORD }), { cookie })).toEqual({
      ok: true,
      outcome: "set",
    });
    expect(await signedInAs(auth, second)).toBe(email);
  });

  it("keeps one password when two first passwords are set at once: the other answers current_password_required", async () => {
    const provider = withPasswords();
    const auth = authFor(provider);
    const email = freshEmail("race");
    const { user, cookie } = await addUser(provider, email);
    // Past the reset window, so a set that runs second without racing answers the same.
    await ageSessions(user.id, 60 * MINUTE);

    const passwords = [PASSWORD, OTHER_PASSWORD];
    const results = await Promise.all(
      passwords.map((newPassword) =>
        asAction(() => auth.password.set({ newPassword }), { cookie }),
      ),
    );

    expect(results).toEqual(
      expect.arrayContaining([
        { ok: true, outcome: "set" },
        { ok: false, code: "current_password_required" },
      ]),
    );
    const rows = await h.database.db
      .select({ id: fixtureTables.account.id })
      .from(fixtureTables.account)
      .where(eq(fixtureTables.account.userId, user.id));
    expect(rows).toHaveLength(1);
    const kept = passwords[results.findIndex((result) => result.ok)] as string;
    const lost = passwords[results.findIndex((result) => !result.ok)] as string;
    expect(await asAction(() => auth.signInWithPassword({ email, password: kept }))).toEqual({
      ok: true,
    });
    expect(await asAction(() => auth.signInWithPassword({ email, password: lost }))).toEqual({
      ok: false,
      code: "refused",
    });
  });
});

describe("current-password guesses through password.set", () => {
  it("spend the account's sign-in budget, then answer rate_limited, for sign-in too", async () => {
    const provider = withPasswords();
    const email = freshEmail("guess-change");
    const { cookie } = await addUser(provider, email, PASSWORD);
    const auth = authFor(provider, { passwordRateLimitPerAccountPerHour: 3 });
    const guess = () =>
      asAction(
        () =>
          auth.password.set({ currentPassword: "not the password", newPassword: OTHER_PASSWORD }),
        { cookie },
      );

    for (let i = 0; i < 3; i++) {
      expect(await guess()).toEqual({ ok: false, code: "wrong_password" });
    }
    expect(await guess()).toEqual({ ok: false, code: "rate_limited" });
    // The right current password is refused too, and so is a sign-in to that account.
    expect(
      await asAction(
        () => auth.password.set({ currentPassword: PASSWORD, newPassword: OTHER_PASSWORD }),
        { cookie },
      ),
    ).toEqual({ ok: false, code: "rate_limited" });
    expect(await asAction(() => auth.signInWithPassword({ email, password: PASSWORD }))).toEqual({
      ok: false,
      code: "rate_limited",
    });
  });

  it("share the budget with sign-in, spelled as the session's email", async () => {
    const provider = withPasswords();
    const email = freshEmail("shared");
    const { cookie } = await addUser(provider, email, PASSWORD);
    const auth = authFor(provider, { passwordRateLimitPerAccountPerHour: 1 });

    expect(
      await asAction(() =>
        auth.signInWithPassword({ email: ` ${email.toUpperCase()} `, password: OTHER_PASSWORD }),
      ),
    ).toEqual({ ok: false, code: "refused" });
    expect(
      await asAction(
        () => auth.password.set({ currentPassword: PASSWORD, newPassword: OTHER_PASSWORD }),
        { cookie },
      ),
    ).toEqual({ ok: false, code: "rate_limited" });
  });

  it("are the only set that spends: a first password and a reset spend nothing", async () => {
    const provider = withPasswords();
    const email = freshEmail("nospend");
    const { cookie } = await addUser(provider, email);
    const auth = authFor(provider, { passwordRateLimitPerAccountPerHour: 1 });

    expect(await asAction(() => auth.password.set({ newPassword: PASSWORD }), { cookie })).toEqual({
      ok: true,
      outcome: "set",
    });
    expect(
      await asAction(() => auth.password.set({ newPassword: OTHER_PASSWORD }), { cookie }),
    ).toEqual({ ok: true, outcome: "reset" });
    expect(await countOf(`account:${email}`)).toBeUndefined();
    expect(
      await asAction(() => auth.signInWithPassword({ email, password: OTHER_PASSWORD })),
    ).toEqual({ ok: true });
  });

  it("answer unavailable when the budget store fails, and change nothing", async () => {
    const provider = withPasswords();
    const email = freshEmail("store-down");
    const { cookie } = await addUser(provider, email, PASSWORD);
    const failing: RateLimitStore = {
      hit: async () => {
        throw new Error("relation does not exist");
      },
    };
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const auth = authFor(
        { ...provider, limiter: failing },
        { passwordRateLimitPerAccountPerHour: 10 },
      );
      expect(
        await asAction(
          () => auth.password.set({ currentPassword: PASSWORD, newPassword: OTHER_PASSWORD }),
          { cookie },
        ),
      ).toEqual({ ok: false, code: "unavailable" });
    } finally {
      error.mockRestore();
    }
    expect(
      await asAction(() => authFor(provider).signInWithPassword({ email, password: PASSWORD })),
    ).toEqual({ ok: true });
  });

  it("answer wrong_password for a current password longer than any password can be", async () => {
    const provider = withPasswords();
    const { cookie } = await addUser(provider, freshEmail("long-current"), PASSWORD);
    const auth = authFor(provider);
    expect(
      await asAction(
        () => auth.password.set({ currentPassword: "x".repeat(65), newPassword: OTHER_PASSWORD }),
        { cookie },
      ),
    ).toEqual({ ok: false, code: "wrong_password" });
  });
});

describe("Better Auth's log", () => {
  it("is left as Better Auth writes it when passwords are off", () => {
    const options = (h.build() as BetterAuthProvider).instance.options as { logger?: unknown };
    expect(options.logger).toBeUndefined();
    const withPw = withPasswords().instance.options as { logger?: unknown };
    expect(withPw.logger).toBeDefined();
  });
});

describe("without emailAndPassword", () => {
  it("answers unavailable everywhere, spends no budget, and has() is false", async () => {
    const email = freshEmail("off");
    const { cookie } = await addUser(withPasswords(), email, PASSWORD);
    const provider = h.build() as BetterAuthProvider;
    expect(provider.password).toBeUndefined();
    const hit = vi.fn(async () => ({ allowed: true, retryAfterSeconds: 0 }));
    const auth = createAuth({ provider: { ...provider, limiter: { hit } } });

    expect(await asAction(() => auth.signInWithPassword({ email, password: PASSWORD }))).toEqual({
      ok: false,
      code: "unavailable",
    });
    expect(
      await asAction(
        () => auth.password.set({ currentPassword: PASSWORD, newPassword: OTHER_PASSWORD }),
        { cookie },
      ),
    ).toEqual({ ok: false, code: "unavailable" });
    expect(await asAction(() => auth.password.has(), { cookie })).toBe(false);
    expect(hit).not.toHaveBeenCalled();
  });
});
