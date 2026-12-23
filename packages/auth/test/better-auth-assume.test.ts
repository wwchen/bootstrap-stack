import { readFileSync } from "node:fs";
import { countSinkLines } from "@wwchen/stack-notify";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  type AuthHarness,
  BASE_URL,
  fixtureTables,
  headersWith,
  sessionCookie,
  signInByMagicLink,
  startAuth,
} from "./helpers/auth.ts";

/**
 * The provider's side of assuming a role against a throwaway database: the acting fields on the session it reads, the lookups and records `createAuth` builds on, and the magic link handed back instead of mailed.
 */

let h: AuthHarness;

beforeAll(async () => {
  h = await startAuth();
});

afterAll(async () => {
  await h.stop();
});

let counter = 0;
const freshEmail = (name: string) => `${name}-${++counter}@example.com`;

/** Signs `email` in and returns the session cookie and the session's id. */
async function signIn(email: string): Promise<{ cookie: string; sessionId: string }> {
  const cookie = await signInByMagicLink(h.provider, h.sink, email);
  const session = await h.provider.getSession(headersWith(cookie));
  if (!session) throw new Error("no session after sign-in");
  return { cookie, sessionId: session.id };
}

const eventsOf = (sessionId: string) =>
  h.database.db
    .select()
    .from(fixtureTables.assumeEvent)
    .where(eq(fixtureTables.assumeEvent.sessionId, sessionId));

describe("the acting fields", () => {
  it("returns the raw acting fields", async () => {
    const admin = await h.provider.users.add(freshEmail("admin"), "admin");
    const other = await h.provider.users.add(freshEmail("other"));
    const { cookie, sessionId } = await signIn(admin.email);

    const before = await h.provider.getSession(headersWith(cookie));
    expect(before).toMatchObject({ id: sessionId, impersonatingUserId: null, viewAsUser: false });
    expect(before?.user.id).toBe(admin.id);

    await h.provider.assume.setState(sessionId, {
      impersonatingUserId: other.id,
      viewAsUser: false,
    });
    // Read straight after the write: the session read goes to the database, so the new state shows at once.
    expect(await h.provider.getSession(headersWith(cookie))).toMatchObject({
      id: sessionId,
      impersonatingUserId: other.id,
      viewAsUser: false,
      user: { id: admin.id },
    });

    await h.provider.assume.setState(sessionId, { impersonatingUserId: null, viewAsUser: true });
    expect(await h.provider.getSession(headersWith(cookie))).toMatchObject({
      impersonatingUserId: null,
      viewAsUser: true,
    });
  });

  it("deleting the target clears the column", async () => {
    const admin = await h.provider.users.add(freshEmail("admin"), "admin");
    const target = await h.provider.users.add(freshEmail("target"));
    const { cookie, sessionId } = await signIn(admin.email);
    await h.provider.assume.setState(sessionId, {
      impersonatingUserId: target.id,
      viewAsUser: false,
    });

    await h.provider.users.remove(target.id);

    const session = await h.provider.getSession(headersWith(cookie));
    expect(session).toMatchObject({ id: sessionId, impersonatingUserId: null });
    expect(session?.user.id).toBe(admin.id);
  });

  it("takes neither field from a caller of Better Auth's routes", async () => {
    const admin = await h.provider.users.add(freshEmail("admin"), "admin");
    const other = await h.provider.users.add(freshEmail("other"));
    const { cookie } = await signIn(admin.email);

    const response = await h.provider.handler(
      new Request(`${BASE_URL}/api/auth/update-session`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: BASE_URL, cookie },
        body: JSON.stringify({ impersonatingUserId: other.id, viewAsUser: true }),
      }),
    );

    // Better Auth drops fields it never takes from a caller, and refuses an update left with none.
    expect(response.status).toBe(400);
    expect(await h.provider.getSession(headersWith(cookie))).toMatchObject({
      impersonatingUserId: null,
      viewAsUser: false,
    });
  });
});

describe("lookups", () => {
  it("finds users by id and email", async () => {
    const pat = await h.provider.users.add(freshEmail("pat"));

    expect(await h.provider.assume.userById(pat.id)).toEqual(pat);
    expect(await h.provider.assume.userByEmail(`  ${pat.email.toUpperCase()} `)).toEqual(pat);
    expect(await h.provider.assume.userByEmail("nobody@example.com")).toBeNull();
    expect(await h.provider.assume.userById(crypto.randomUUID())).toBeNull();
    // Not a uuid: no user, not a database error.
    expect(await h.provider.assume.userById("not-a-uuid")).toBeNull();
  });
});

describe("records", () => {
  it("records and ends events", async () => {
    const admin = await h.provider.users.add(freshEmail("admin"), "admin");
    const target = await h.provider.users.add(freshEmail("target"));
    const { sessionId } = await signIn(admin.email);
    const { sessionId: otherSessionId } = await signIn(admin.email);

    await h.provider.assume.record({
      sessionId,
      actor: admin,
      target,
      kind: "impersonate",
      mode: "see",
      environment: "development",
      clientAddress: "203.0.113.7",
    });
    await h.provider.assume.record({
      sessionId: otherSessionId,
      actor: admin,
      target: null,
      kind: "view_as_user",
      mode: "view_as_user",
      environment: "preview",
      clientAddress: null,
    });

    const [opened] = await eventsOf(sessionId);
    expect(opened).toMatchObject({
      sessionId,
      actorUserId: admin.id,
      actorEmail: admin.email,
      targetUserId: target.id,
      targetEmail: target.email,
      kind: "impersonate",
      mode: "see",
      environment: "development",
      clientAddress: "203.0.113.7",
      endedAt: null,
    });
    expect(opened.startedAt).toBeInstanceOf(Date);

    await h.provider.assume.endRecords(sessionId);

    const [ended] = await eventsOf(sessionId);
    expect(ended.endedAt).toBeInstanceOf(Date);
    const [untouched] = await eventsOf(otherSessionId);
    expect(untouched.endedAt).toBeNull();

    // A row already ended keeps its end.
    await h.provider.assume.endRecords(sessionId);
    const [again] = await eventsOf(sessionId);
    expect(again.endedAt).toEqual(ended.endedAt);
  });

  it("records a sign-in without mail with nobody as the actor", async () => {
    const target = await h.provider.users.add(freshEmail("target"));
    await h.provider.assume.record({
      sessionId: null,
      actor: null,
      target,
      kind: "sign_in_without_mail",
      mode: null,
      environment: "preview",
      clientAddress: "198.51.100.4",
    });

    const rows = await h.database.db
      .select()
      .from(fixtureTables.assumeEvent)
      .where(eq(fixtureTables.assumeEvent.targetUserId, target.id));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      sessionId: null,
      actorUserId: null,
      actorEmail: null,
      targetEmail: target.email,
      kind: "sign_in_without_mail",
      mode: null,
      clientAddress: "198.51.100.4",
    });
  });
});

describe("links without mail", () => {
  it("links without mail", async () => {
    const pat = await h.provider.users.add(freshEmail("pat"));
    const before = countSinkLines(h.sink);

    const link = await h.provider.signIn.linkWithoutMail(
      `  ${pat.email.toUpperCase()}`,
      "/x",
      "/sign-in?next=%2Fx",
    );

    expect(link).toContain(`${BASE_URL}/api/auth/magic-link/verify?token=`);
    expect(countSinkLines(h.sink)).toBe(before);
    const opened = await h.provider.handler(new Request(link ?? ""));
    expect(new URL(opened.headers.get("location") ?? "", BASE_URL).pathname).toBe("/x");
    const cookie = sessionCookie(opened);
    expect(cookie).toBeDefined();
    const session = await h.provider.getSession(headersWith(cookie ?? ""));
    expect(session?.user.id).toBe(pat.id);
  });

  it("refuses an unknown email", async () => {
    const before = countSinkLines(h.sink);
    expect(
      await h.provider.signIn.linkWithoutMail("nobody-here@example.com", "/", "/sign-in?next=%2F"),
    ).toBeNull();
    expect(
      await h.provider.signIn.linkWithoutMail("not an email", "/", "/sign-in?next=%2F"),
    ).toBeNull();
    expect(countSinkLines(h.sink)).toBe(before);
  });

  it("mails an ordinary link requested alongside one", async () => {
    const pat = await h.provider.users.add(freshEmail("pat"));
    const before = countSinkLines(h.sink);
    const [link] = await Promise.all([
      h.provider.signIn.linkWithoutMail(pat.email, "/", "/sign-in?next=%2F"),
      // Requested alongside a mail-free link: still mailed, and signs in.
      signInByMagicLink(h.provider, h.sink, pat.email),
    ]);
    expect(link).toContain(`${BASE_URL}/api/auth/magic-link/verify?token=`);
    expect(countSinkLines(h.sink)).toBe(before + 1);
    expect(readFileSync(h.sink, "utf8")).not.toContain(link ?? "");
  });
});
