import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { DuplicateUserError, LastAdminError, UserNotFoundError } from "../src/better-auth/index.ts";
import {
  type AuthHarness,
  fixtureTables,
  headersWith,
  signInByMagicLink,
  startAuth,
} from "./helpers/auth.ts";

/** Who gets in: adding, listing, promoting and removing people, and the last-admin rule. */

let h: AuthHarness;
const { appUser, session, account } = fixtureTables;

beforeAll(async () => {
  h = await startAuth();
});

afterAll(async () => {
  await h.stop();
});

beforeEach(async () => {
  await h.database.db.delete(appUser);
});

describe("users.add", () => {
  it("stores a trimmed, lower-cased, verified email with role user", async () => {
    const pat = await h.provider.users.add(" Pat@Example.com ");

    expect(pat).toMatchObject({ email: "pat@example.com", role: "user", name: "pat" });
    expect(pat.createdAt).toBeInstanceOf(Date);
    const rows = await h.database.db.select().from(appUser);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: pat.id, emailVerified: true, role: "user" });
  });

  it("adds an admin when asked", async () => {
    const admin = await h.provider.users.add("a@example.com", "admin");
    expect(admin.role).toBe("admin");
  });

  it("throws DuplicateUserError for an email already here, in any casing", async () => {
    await h.provider.users.add("pat@example.com");

    await expect(h.provider.users.add("PAT@example.com ")).rejects.toBeInstanceOf(
      DuplicateUserError,
    );
    await expect(h.provider.users.add("pat@example.com", "admin")).rejects.toBeInstanceOf(
      DuplicateUserError,
    );
    const rows = await h.database.db.select().from(appUser);
    expect(rows.map((row) => row.role)).toEqual(["user"]);
  });

  it("refuses a non-email", async () => {
    await expect(h.provider.users.add("nope")).rejects.toThrow(/email/);
    await expect(h.provider.users.add("   ")).rejects.toThrow(/email/);
  });

  it("refuses an email longer than 254 characters, the longest a sign-in link is sent to", async () => {
    const long = (length: number) => `${"a".repeat(length - "@example.com".length)}@example.com`;

    await expect(h.provider.users.add(long(255))).rejects.toThrow(/email/);
    expect(await h.database.db.select().from(appUser)).toHaveLength(0);

    expect(await h.provider.users.add(long(254))).toMatchObject({ email: long(254) });
  });

  it("is backed by the database: an email that is not normalised cannot be stored", async () => {
    await expect(
      h.database.db.insert(appUser).values({ id: randomUUID(), name: "x", email: "X@example.com" }),
    ).rejects.toThrow();
  });
});

describe("users.list", () => {
  it("lists users in the order they were added", async () => {
    const a = await h.provider.users.add("a@example.com");
    const b = await h.provider.users.add("b@example.com", "admin");

    const rows = await h.provider.users.list();

    expect(rows).toEqual([a, b]);
  });
});

describe("users.setRole", () => {
  it("promotes, treats the same role as a no-op, and keeps one admin", async () => {
    const admin = await h.provider.users.add("a@example.com", "admin");
    const pat = await h.provider.users.add("p@example.com");

    await h.provider.users.setRole(admin.id, "admin");
    await h.provider.users.setRole(pat.id, "admin");
    await h.provider.users.setRole(admin.id, "user");

    const roles = Object.fromEntries((await h.provider.users.list()).map((u) => [u.id, u.role]));
    expect(roles).toEqual({ [admin.id]: "user", [pat.id]: "admin" });
  });

  it("answers UserNotFoundError for an unknown or malformed id", async () => {
    await expect(h.provider.users.setRole(randomUUID(), "admin")).rejects.toBeInstanceOf(
      UserNotFoundError,
    );
    await expect(h.provider.users.setRole("not-a-uuid", "admin")).rejects.toBeInstanceOf(
      UserNotFoundError,
    );
  });
});

describe("users.remove", () => {
  it("deletes the user with their sessions and accounts", async () => {
    await h.provider.users.add("a@example.com", "admin");
    const pat = await h.provider.users.add("pat@example.com");
    const keep = await h.provider.users.add("keep@example.com");
    for (const userId of [pat.id, keep.id]) {
      await h.database.db.insert(session).values({
        id: randomUUID(),
        token: randomUUID(),
        expiresAt: new Date(Date.now() + 60_000),
        userId,
      });
      await h.database.db.insert(account).values({
        id: randomUUID(),
        accountId: `g-${userId}`,
        providerId: "google",
        userId,
      });
    }

    await h.provider.users.remove(pat.id);

    expect(await h.database.db.select().from(appUser).where(eq(appUser.id, pat.id))).toEqual([]);
    expect(await h.database.db.select().from(session).where(eq(session.userId, pat.id))).toEqual(
      [],
    );
    expect(await h.database.db.select().from(account).where(eq(account.userId, pat.id))).toEqual(
      [],
    );
    expect(await h.database.db.select().from(session)).toHaveLength(1);
    expect(await h.database.db.select().from(account)).toHaveLength(1);
  });

  it("signs a removed person out at once", async () => {
    const sam = await h.provider.users.add("sam@example.com");
    const cookie = await signInByMagicLink(h.provider, h.sink, "sam@example.com");

    await h.provider.users.remove(sam.id);

    expect(await h.provider.getSession(headersWith(cookie))).toBeNull();
  });

  it("removes nothing when an app table still references the user", async () => {
    await h.provider.users.add("a@example.com", "admin");
    const pat = await h.provider.users.add("pat@example.com");
    await h.database.db.insert(session).values({
      id: randomUUID(),
      token: randomUUID(),
      expiresAt: new Date(Date.now() + 60_000),
      userId: pat.id,
    });
    await h.database.db.insert(account).values({
      id: randomUUID(),
      accountId: `g-${pat.id}`,
      providerId: "google",
      userId: pat.id,
    });
    await h.database.db.execute(
      sql`create table app_note (id serial primary key, user_id uuid references app_user(id))`,
    );
    try {
      await h.database.db.execute(sql`insert into app_note (user_id) values (${pat.id})`);

      await expect(h.provider.users.remove(pat.id)).rejects.toThrow();

      expect(await h.database.db.select().from(appUser).where(eq(appUser.id, pat.id))).toHaveLength(
        1,
      );
      expect(
        await h.database.db.select().from(session).where(eq(session.userId, pat.id)),
      ).toHaveLength(1);
      expect(
        await h.database.db.select().from(account).where(eq(account.userId, pat.id)),
      ).toHaveLength(1);
    } finally {
      await h.database.db.execute(sql`drop table if exists app_note`);
    }
  });

  it("answers UserNotFoundError for an unknown or malformed id", async () => {
    await expect(h.provider.users.remove(randomUUID())).rejects.toBeInstanceOf(UserNotFoundError);
    await expect(h.provider.users.remove("not-a-uuid")).rejects.toBeInstanceOf(UserNotFoundError);
  });
});

describe("the last admin", () => {
  it("the last admin cannot be removed or demoted", async () => {
    const admin = await h.provider.users.add("a@example.com", "admin");
    await h.provider.users.add("p@example.com");

    await expect(h.provider.users.remove(admin.id)).rejects.toBeInstanceOf(LastAdminError);
    await expect(h.provider.users.setRole(admin.id, "user")).rejects.toBeInstanceOf(LastAdminError);

    const [row] = await h.database.db.select().from(appUser).where(eq(appUser.id, admin.id));
    expect(row.role).toBe("admin");
  });

  it("can be removed or demoted once another admin exists", async () => {
    const first = await h.provider.users.add("a@example.com", "admin");
    const second = await h.provider.users.add("b@example.com", "admin");

    await h.provider.users.setRole(first.id, "user");
    await expect(h.provider.users.remove(second.id)).rejects.toBeInstanceOf(LastAdminError);
    await h.provider.users.setRole(first.id, "admin");
    await h.provider.users.remove(second.id);

    expect((await h.provider.users.list()).map((u) => u.email)).toEqual(["a@example.com"]);
  });
});
