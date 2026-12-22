import { createHmac } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  countSinkLines,
  createMailer,
  type Mail,
  type Mailer,
  waitForLink,
} from "@wwchen/stack-notify";
import { count, eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { betterAuthProvider } from "../src/better-auth/index.ts";
import { betterAuthInstance } from "../src/better-auth/instance.ts";
import type { AuthProvider } from "../src/types.ts";
import * as userTableFixture from "./fixtures/user-table/schema.ts";
import {
  type AuthHarness,
  BASE_URL,
  fixtureSignUpLimit,
  fixtureTables,
  headersWith,
  SECRET,
  sessionCookie,
  signInByMagicLink,
  startAuth,
} from "./helpers/auth.ts";
import { startTestDatabase } from "./helpers/database.ts";
import { freshGoogle, GOOGLE, idTokenSignIn, redirectSignIn } from "./helpers/google.ts";

/**
 * The provider with sign-up open: who gets an account, by which path, and how the mail it sends to strangers is counted and capped. The sink file is the inbox; a test that reads a mail's text records it with its own mailer.
 */

let h: AuthHarness;
let open: AuthProvider;

beforeAll(async () => {
  h = await startAuth();
  open = h.buildOpen();
});

afterAll(async () => {
  await h.stop();
});

afterEach(() => {
  vi.restoreAllMocks();
});

const { appUser, account } = fixtureTables;

const userCount = async (harness = h) => {
  const [{ n }] = await harness.database.db.select({ n: count() }).from(appUser);
  return n;
};

const userByEmail = async (email: string) => {
  const rows = await h.database.db.select().from(appUser).where(eq(appUser.email, email));
  return rows[0];
};

const limitRows = (harness = h) => harness.database.db.select().from(fixtureSignUpLimit);

const addressKey = (email: string) =>
  `address:${createHmac("sha256", SECRET).update(email).digest("hex")}`;

/** The sum of the counts under `key`, over every window. */
const countOf = async (key: string, harness = h) =>
  (await limitRows(harness))
    .filter((row) => row.key === key)
    .reduce((sum, row) => sum + row.count, 0);

function post(path: string, body: object, cookie?: string): Request {
  return new Request(`${BASE_URL}/api/auth${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: BASE_URL,
      ...(cookie ? { cookie } : {}),
    },
    body: JSON.stringify(body),
  });
}

const WINDOW_MS = 15 * 60 * 1000;

/**
 * Waits out the current link window when fewer than two seconds of it are left. An address counts per window (the 15-minute link lifetime), so a test whose requests must land in one window would fail on a run that crosses a window's end.
 */
async function inOneWindow() {
  const left = WINDOW_MS - (Date.now() % WINDOW_MS);
  if (left < 2_000) await new Promise((resolve) => setTimeout(resolve, left + 50));
}

/** Requests a link through `provider` and reads it from `sink`. */
async function requestLink(provider: AuthProvider, email: string, next = "/", sink = h.sink) {
  const before = countSinkLines(sink);
  expect(await provider.signIn.magicLink(email, next)).toEqual({ ok: true });
  return waitForLink(sink, before, 2_000);
}

/** A mailer that keeps every mail it is given. */
function recordingMailer(): Mailer & { sent: Mail[] } {
  const sent: Mail[] = [];
  return {
    sent,
    async send(m) {
      sent.push(m);
    },
  };
}

const IGNORE_LINE = "If you didn't ask for this link, you can ignore this email.";

describe("a link for an address with no account", () => {
  const email = "first@example.com";
  let link: string;
  let userId: string;

  it("mails an address with no account one link and creates no user", async () => {
    const users = await userCount();
    const before = countSinkLines(h.sink);

    expect(await open.signIn.magicLink(email, "/welcome")).toEqual({ ok: true });

    link = await waitForLink(h.sink, before, 2_000);
    expect(countSinkLines(h.sink)).toBe(before + 1);
    expect(await userCount()).toBe(users);
  });

  it("creates a verified user on opening the link, named for the address, and signs them in", async () => {
    const response = await open.handler(new Request(link));

    expect(response.status).toBe(302);
    expect(new URL(response.headers.get("location") ?? "", link).pathname).toBe("/welcome");
    const cookie = sessionCookie(response);
    if (!cookie) throw new Error("no session cookie");
    const current = await open.getSession(headersWith(cookie));
    expect(current?.user).toMatchObject({ email, name: "first", role: "user" });
    const row = await userByEmail(email);
    expect(row).toMatchObject({ email, name: "first", role: "user", emailVerified: true });
    userId = row.id;
  });

  it("signs the same user in on a later request", async () => {
    const users = await userCount();

    const cookie = await signInByMagicLink(open, h.sink, email);

    expect((await open.getSession(headersWith(cookie)))?.user.id).toBe(userId);
    expect(await userCount()).toBe(users);
  });
});

describe("magic links with sign-up open", () => {
  it("keeps a name the route was given, cut to 100 characters", async () => {
    const email = "named@example.com";
    const before = countSinkLines(h.sink);

    const response = await open.handler(
      post("/sign-in/magic-link", { email, name: `  ${"N".repeat(150)}  `, callbackURL: "/" }),
    );

    expect(response.status).toBe(200);
    const link = await waitForLink(h.sink, before, 2_000);
    expect(sessionCookie(await open.handler(new Request(link)))).toBeDefined();
    expect((await userByEmail(email)).name).toBe("N".repeat(100));
  });

  it("holds back the request after linksPerAddress, answering as the first did", async () => {
    await inOneWindow();
    const capped = h.buildOpen({ linksPerAddress: 2 });
    const email = "capped@example.com";

    let before = countSinkLines(h.sink);
    const first = await capped.signIn.magicLink(email, "/");
    const earlier = await waitForLink(h.sink, before, 2_000);
    await requestLink(capped, email);
    before = countSinkLines(h.sink);

    const third = await capped.signIn.magicLink(email, "/");

    expect(third).toEqual(first);
    expect(countSinkLines(h.sink)).toBe(before);
    expect(sessionCookie(await capped.handler(new Request(earlier)))).toBeDefined();
  });

  it("holds back an address with no account at the day's cap, still mails a member, and says paused", async () => {
    const own = await startAuth();
    try {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const daily = own.buildOpen({ linksPerDay: 2 });
      await daily.users.add("day-member@example.com");
      expect(await daily.signUp?.paused()).toBe(false);

      await requestLink(daily, "day-one@example.com", "/", own.sink);
      expect(await daily.signUp?.paused()).toBe(false);
      await requestLink(daily, "day-two@example.com", "/", own.sink);
      expect(await daily.signUp?.paused()).toBe(true);
      expect(warn).toHaveBeenCalledOnce();

      const before = countSinkLines(own.sink);
      expect(await daily.signIn.magicLink("day-three@example.com", "/")).toEqual({ ok: true });
      expect(countSinkLines(own.sink)).toBe(before);

      await requestLink(daily, "day-member@example.com", "/", own.sink);
      expect(await userCount(own)).toBe(1);
    } finally {
      await own.stop();
    }
  });

  it("counts a request through the route as the action's", async () => {
    await inOneWindow();
    const email = "route-counted@example.com";
    const dayBefore = await countOf("day");

    await requestLink(open, email);
    expect(await countOf(addressKey(email))).toBe(1);
    expect(await countOf("day")).toBe(dayBefore + 1);

    const before = countSinkLines(h.sink);
    const response = await open.handler(post("/sign-in/magic-link", { email, callbackURL: "/" }));
    expect(response.status).toBe(200);
    await waitForLink(h.sink, before, 2_000);

    expect(await countOf(addressKey(email))).toBe(2);
    expect(await countOf("day")).toBe(dayBefore + 2);
  });

  it("counts an address once however it is typed", async () => {
    await inOneWindow();
    const normalised = "new.person@example.com";

    const byAction = await requestLink(open, " New.Person@Example.com ");
    const before = countSinkLines(h.sink);
    const response = await open.handler(
      post("/sign-in/magic-link", { email: "New.Person@example.com", callbackURL: "/" }),
    );
    expect(response.status).toBe(200);
    const byRoute = await waitForLink(h.sink, before, 2_000);

    expect(await countOf(addressKey(normalised))).toBe(2);

    expect(sessionCookie(await open.handler(new Request(byAction)))).toBeDefined();
    expect(sessionCookie(await open.handler(new Request(byRoute)))).toBeDefined();
    const people = (await h.database.db.select().from(appUser)).filter(
      (row) => row.email.toLowerCase() === normalised,
    );
    expect(people.map((row) => row.email)).toEqual([normalised]);
  });

  it("answers the route the same when a cap holds the mail back", async () => {
    await inOneWindow();
    const capped = h.buildOpen({ linksPerAddress: 1 });
    const request = () =>
      capped.handler(
        post("/sign-in/magic-link", { email: "route-capped@example.com", callbackURL: "/" }),
      );
    const before = countSinkLines(h.sink);

    const first = await request();
    await waitForLink(h.sink, before, 2_000);
    const second = await request();

    expect(second.status).toBe(first.status);
    expect(await second.text()).toBe(await first.text());
    expect(countSinkLines(h.sink)).toBe(before + 1);
  });

  it("adds the ignore line to the mail, and not when closed", async () => {
    const openMail = recordingMailer();
    const closedMail = recordingMailer();
    await h.provider.users.add("ignore-member@example.com");

    await h.buildOpen({}, { mailer: openMail }).signIn.magicLink("ignore-new@example.com", "/");
    await h.build({ mailer: closedMail }).signIn.magicLink("ignore-member@example.com", "/");

    expect(openMail.sent).toHaveLength(1);
    expect(openMail.sent[0].to).toBe("ignore-new@example.com");
    expect(openMail.sent[0].text.endsWith(`\n\n${IGNORE_LINE}`)).toBe(true);
    expect(closedMail.sent).toHaveLength(1);
    expect(closedMail.sent[0].text).not.toContain(IGNORE_LINE);
  });

  it("answers unavailable and mails nothing when the count cannot be written", async () => {
    const database = await startTestDatabase({
      migrationsFolder: fileURLToPath(new URL("./fixtures/user-table/drizzle", import.meta.url)),
    });
    const sinkDir = mkdtempSync(join(tmpdir(), "stack-auth-sign-up-"));
    try {
      const error = vi.spyOn(console, "error").mockImplementation(() => {});
      const sink = join(sinkDir, "links.log");
      const provider = betterAuthProvider({
        db: database.db,
        tables: { ...userTableFixture, signUpLimit: fixtureSignUpLimit },
        baseURL: BASE_URL,
        secret: SECRET,
        mailer: createMailer({ mode: "sink", sinkPath: sink }),
        signUp: { open: true },
      });

      expect(await provider.signIn.magicLink("no-table@example.com", "/")).toEqual({
        ok: false,
        code: "unavailable",
      });
      expect(countSinkLines(sink)).toBe(0);
      expect(error).toHaveBeenCalled();
    } finally {
      rmSync(sinkDir, { recursive: true, force: true });
      await database.stop();
    }
  });

  it("keeps its counts when the send fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const failing: Mailer = {
      async send() {
        throw new Error("the mail service refused");
      },
    };
    const email = "send-fails@example.com";
    const dayBefore = await countOf("day");

    const result = await h.buildOpen({}, { mailer: failing }).signIn.magicLink(email, "/");

    expect(result).toEqual({ ok: false, code: "unavailable" });
    expect(await countOf(addressKey(email))).toBe(1);
    expect(await countOf("day")).toBe(dayBefore + 1);
  });

  it("creates no user from a link opened after sign-up closed", async () => {
    const link = await requestLink(open, "closed-later@example.com", "/");
    const users = await userCount();

    const response = await h.provider.handler(new Request(link));

    expect(sessionCookie(response)).toBeUndefined();
    expect(new URL(response.headers.get("location") ?? "", link).searchParams.get("error")).toBe(
      "new_user_signup_disabled",
    );
    expect(await userCount()).toBe(users);
  });

  it("signing in without mail creates nobody and counts nothing", async () => {
    await h.provider.users.add("without-mail-member@example.com");
    const rows = await limitRows();
    const sink = countSinkLines(h.sink);
    const users = await userCount();

    expect(await open.signIn.linkWithoutMail("without-mail-nobody@example.com", "/")).toBeNull();
    expect(await open.signIn.linkWithoutMail("without-mail-member@example.com", "/")).toContain(
      `${BASE_URL}/api/auth/magic-link/verify?token=`,
    );

    expect(await limitRows()).toEqual(rows);
    expect(countSinkLines(h.sink)).toBe(sink);
    expect(await userCount()).toBe(users);
  });
});

describe("Google with sign-up open", () => {
  let google: AuthProvider;

  beforeAll(() => {
    google = h.buildOpen({}, { google: GOOGLE });
  });

  const accountsOf = (userId: string) =>
    h.database.db.select().from(account).where(eq(account.userId, userId));

  it("creates a user for a verified Google address", async () => {
    const who = freshGoogle();

    const location = await redirectSignIn(google, who);

    expect(location.searchParams.get("error")).toBeNull();
    const user = await userByEmail(who.email);
    expect(user).toMatchObject({ role: "user", name: "Pat Example", emailVerified: true });
    const accounts = await accountsOf(user.id);
    expect(accounts).toHaveLength(1);
    expect(accounts[0]).toMatchObject({
      providerId: "google",
      accountId: who.sub,
      accessToken: null,
      refreshToken: null,
      idToken: null,
    });
  });

  it("refuses an unverified Google address with email_not_verified and creates no user", async () => {
    const users = await userCount();

    const location = await redirectSignIn(google, { ...freshGoogle(), verified: false });

    expect(location.pathname).toBe("/sign-in");
    expect(location.searchParams.get("error")).toBe("email_not_verified");
    expect(await userCount()).toBe(users);
  });

  it("refuses an unverified Google id token with email_not_verified", async () => {
    const users = await userCount();

    const response = await idTokenSignIn(google, { ...freshGoogle(), verified: false });

    expect(response.status).toBe(403);
    expect(((await response.json()) as { code?: string }).code).toBe("email_not_verified");
    expect(sessionCookie(response)).toBeUndefined();
    expect(await userCount()).toBe(users);
  });

  it("links a member's verified Google address, and not an unverified one", async () => {
    const verified = freshGoogle();
    const unverified = { ...freshGoogle(), verified: false };
    const one = await h.provider.users.add(verified.email);
    const two = await h.provider.users.add(unverified.email);

    expect((await redirectSignIn(google, verified)).searchParams.get("error")).toBeNull();
    expect((await redirectSignIn(google, unverified)).searchParams.get("error")).toBe(
      "account_not_linked",
    );

    expect(await accountsOf(one.id)).toHaveLength(1);
    expect(await accountsOf(two.id)).toHaveLength(0);
  });

  it("sends no mail and counts nothing", async () => {
    const rows = await limitRows();
    const sink = countSinkLines(h.sink);

    await redirectSignIn(google, freshGoogle());

    expect(await limitRows()).toEqual(rows);
    expect(countSinkLines(h.sink)).toBe(sink);
  });
});

describe("a signed-in person's own row", () => {
  it("cuts a name a signed-in person sends to 100 characters", async () => {
    const email = "long-name@example.com";
    const cookie = await signInByMagicLink(open, h.sink, email);

    const response = await open.handler(post("/update-user", { name: "N".repeat(5_000) }, cookie));

    expect(response.status).toBe(200);
    expect((await userByEmail(email)).name).toBe("N".repeat(100));
  });

  it("stores no image longer than 2,048 characters", async () => {
    const email = "long-image@example.com";
    const cookie = await signInByMagicLink(open, h.sink, email);
    const url = (length: number) => {
      const start = "https://example.com/";
      return `${start}${"i".repeat(length - start.length)}`;
    };

    const long = await open.handler(post("/update-user", { image: url(5_000) }, cookie));
    expect(long.status).toBe(200);
    expect((await userByEmail(email)).image).toBeNull();

    const short = await open.handler(post("/update-user", { image: url(200) }, cookie));
    expect(short.status).toBe(200);
    expect((await userByEmail(email)).image).toBe(url(200));
  });

  it("refuses a name that is not a string", async () => {
    const email = "name-not-string@example.com";
    const cookie = await signInByMagicLink(open, h.sink, email);
    const before = (await userByEmail(email)).name;

    for (const name of [["N".repeat(5_000)], { a: "N".repeat(5_000) }]) {
      const response = await open.handler(post("/update-user", { name }, cookie));
      expect(response.status).toBe(400);
      expect((await userByEmail(email)).name).toBe(before);
    }
  });

  it("stores no image that is not a string", async () => {
    const email = "image-not-string@example.com";
    const cookie = await signInByMagicLink(open, h.sink, email);

    const response = await open.handler(
      post("/update-user", { image: ["I".repeat(5_000)] }, cookie),
    );

    expect(response.status).toBe(200);
    expect((await userByEmail(email)).image).toBeNull();
  });
});

describe("the provider's settings", () => {
  it("creates no user by password with sign-up open", async () => {
    const provider = h.buildOpen({}, { emailAndPassword: {} });
    const users = await userCount();

    await expect(
      betterAuthInstance(provider).api.signUpEmail({
        body: {
          email: "password-new@example.com",
          password: "correct horse battery",
          name: "Nobody",
        },
      }),
    ).rejects.toThrow();

    expect(await userCount()).toBe(users);
  });

  it("throws when built open with no counting table", () => {
    expect(() =>
      betterAuthProvider({
        db: h.database.db,
        tables: fixtureTables,
        baseURL: BASE_URL,
        secret: SECRET,
        mailer: createMailer({ mode: "sink", sinkPath: h.sink }),
        signUp: { open: true },
      } as never),
    ).toThrow(
      "signUp is open but tables has no signUpLimit: export it from the app's schema and pass it",
    );
  });

  it("throws on a cap that is not a positive integer", () => {
    expect(() => h.buildOpen({ linksPerAddress: 0 })).toThrow(
      "signUp.linksPerAddress must be a positive integer",
    );
    expect(() => h.buildOpen({ linksPerDay: 1.5 })).toThrow(
      "signUp.linksPerDay must be a positive integer",
    );
  });

  it("has no signUp on a closed provider", () => {
    expect(h.provider.signUp).toBeUndefined();
    expect(open.signUp).toBeDefined();
  });
});
