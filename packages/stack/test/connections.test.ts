import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CONNECT_COOKIE,
  type ConnectionProvider,
  type Connections,
  createConnections,
  decryptToken,
  encryptToken,
  parseEncryptionKey,
  TokenKeyError,
} from "../src/connections/index.ts";
import { startTestDatabase, type TestDatabase } from "../src/db/testing/index.ts";
import * as fixture from "./fixtures/schema.ts";

const { appUser, connection } = fixture;
const migrationsFolder = "test/fixtures/drizzle";

/** Connected accounts: token encryption, the start/callback flow, and what is stored. */

const KEY = Buffer.alloc(32, 7).toString("base64");
const BASE = "https://app.example.com";

describe("token encryption", () => {
  const key = parseEncryptionKey(KEY);

  it("round-trips, in the v1:<iv>:<tag>:<ciphertext> format", () => {
    const box = encryptToken("secret-token", key);
    expect(box).toMatch(/^v1:[\w-]+:[\w-]+:[\w-]+$/);
    expect(box).not.toContain("secret-token");
    expect(decryptToken(box, key)).toBe("secret-token");
  });

  it("uses a fresh IV every time", () => {
    expect(encryptToken("t", key)).not.toBe(encryptToken("t", key));
  });

  it("decrypts a fixed v1 token, so stored tokens keep decrypting across versions", () => {
    // Made once, outside this module, from the documented format with a fixed IV.
    const stored =
      "v1:AwMDAwMDAwMDAwMD:21ENvutv0tX_piXnTN9hYg:UZHIZjQFLTYVMiY4xj6RIZlUhcLCpLkWQKzq0Jc";
    expect(decryptToken(stored, key)).toBe("token-stored-in-the-v1-format");
  });

  it("names the key, never the token, when the key is wrong", () => {
    const box = encryptToken("secret-token", key);
    const other = parseEncryptionKey(Buffer.alloc(32, 8).toString("base64"));
    expect(() => decryptToken(box, other)).toThrow(/TOKEN_ENCRYPTION_KEY/);
  });

  it("refuses a tampered or malformed box", () => {
    const [v, iv, tag, ct] = encryptToken("secret-token", key).split(":");
    const flipped = `${ct?.[0] === "A" ? "B" : "A"}${ct?.slice(1)}`;
    expect(() => decryptToken([v, iv, tag, flipped].join(":"), key)).toThrow();
    expect(() => decryptToken("v2:a:b:c", key)).toThrow(/format/);
    expect(() => decryptToken("v1:a:b", key)).toThrow(/format/);
    expect(() => decryptToken("v1:a:b:c:d", key)).toThrow(/format/);
  });

  it("explains a missing or wrong-sized key", () => {
    expect(() => parseEncryptionKey(undefined)).toThrow(TokenKeyError);
    expect(() => parseEncryptionKey("")).toThrow(/not set/);
    expect(() => parseEncryptionKey(Buffer.alloc(16).toString("base64"))).toThrow(/32 bytes/);
  });
});

/** A provider whose `exchange` answers with whatever the test sets. */
function fakeProvider() {
  const calls: { code: string; redirectUri: string }[] = [];
  let answer: () => Promise<{ token: string; subject: string; name: string | null }> =
    async () => ({
      token: "token-1",
      subject: "fsq-1",
      name: "Pat",
    });
  const provider: ConnectionProvider = {
    id: "fake",
    authorizeUrl: ({ redirectUri, state }) =>
      `https://provider.example/auth?${new URLSearchParams({ redirect_uri: redirectUri, state })}`,
    exchange: async ({ code, redirectUri }) => {
      calls.push({ code, redirectUri });
      return answer();
    },
  };
  return {
    provider,
    calls,
    answers: (fn: typeof answer) => {
      answer = fn;
    },
  };
}

describe("the connect flow", () => {
  let database: TestDatabase<typeof fixture>;
  let fake: ReturnType<typeof fakeProvider>;
  let clock: number;
  let connections: Connections;
  let pat: string;
  let sam: string;

  const build = (extra: Partial<Parameters<typeof createConnections>[0]> = {}) =>
    createConnections({
      db: database.db,
      table: connection,
      providers: [fake.provider],
      secret: "connections-test-secret-long-enough",
      encryptionKey: KEY,
      baseURL: BASE,
      now: () => clock,
      ...extra,
    });

  /** Starts a flow as `userId`; returns the state the provider would echo and the nonce cookie. */
  function begin(userId: string, next?: string, c = connections) {
    const res = c.start(userId, "fake", next);
    const location = new URL(res.headers.get("location") ?? "");
    const setCookie = res.headers.get("set-cookie") ?? "";
    return {
      res,
      state: location.searchParams.get("state") ?? "",
      cookie: setCookie.split(";")[0] ?? "",
      setCookie,
    };
  }

  function finish(
    userId: string | null,
    flow: { state: string; cookie: string },
    params: Record<string, string> = { code: "the-code" },
    c = connections,
  ) {
    const url = `${BASE}/api/connections/fake/callback?${new URLSearchParams({ state: flow.state, ...params })}`;
    return c.callback(new Request(url, { headers: { cookie: flow.cookie } }), userId);
  }

  const result = (res: Response) => {
    const location = new URL(res.headers.get("location") ?? "", BASE);
    return {
      path: location.pathname,
      connection: location.searchParams.get("connection"),
      result: location.searchParams.get("result"),
      query: location.searchParams,
    };
  };

  /** A person in the app's own user table; the connections table references it. */
  const addUser = async (email: string): Promise<string> => {
    const [row] = await database.db.insert(appUser).values({ email }).returning({ id: appUser.id });
    if (!row) throw new Error(`no row for ${email}`);
    return row.id;
  };
  const users = () => database.db.select().from(appUser);

  beforeAll(async () => {
    database = await startTestDatabase({ schema: fixture, migrationsFolder });
  });

  afterAll(async () => {
    await database.stop();
  });

  beforeEach(async () => {
    await database.db.delete(appUser);
    fake = fakeProvider();
    clock = Date.parse("2026-12-02T12:00:00Z");
    connections = build();
    pat = await addUser("pat@example.com");
    sam = await addUser("sam@example.com");
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("start redirects to the provider and sets a one-off HttpOnly, Lax, Secure cookie", () => {
    const { res, state, setCookie } = begin(pat);
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toMatch(/^https:\/\/provider\.example\/auth\?/);
    const location = new URL(res.headers.get("location") ?? "");
    expect(location.searchParams.get("redirect_uri")).toBe(`${BASE}/api/connections/fake/callback`);
    expect(state).toMatch(/^[\w-]+\.[\w-]+$/);
    expect(setCookie).toMatch(new RegExp(`^${CONNECT_COOKIE}=[\\w-]+;`));
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("SameSite=Lax");
    expect(setCookie).toContain("Secure");
    expect(setCookie).toContain("Max-Age=600");
  });

  it("leaves Secure off on plain-http development origins", () => {
    const { setCookie } = begin(pat, "/", build({ baseURL: "http://localhost:3000" }));
    expect(setCookie).not.toContain("Secure");
  });

  it("answers 404 for a provider it does not know", async () => {
    const res = connections.start(pat, "nope");
    expect(res.status).toBe(404);
  });

  it("refuses to start without an encryption key, before anyone approves anything", () => {
    expect(() => build({ encryptionKey: undefined }).start(pat, "fake")).toThrow(TokenKeyError);
  });

  it("connects: stores the token encrypted and lands on next with result=connected", async () => {
    const flow = begin(pat, "/settings?tab=accounts");
    const res = await finish(pat, flow);
    expect(res.status).toBe(302);
    expect(result(res)).toMatchObject({
      path: "/settings",
      connection: "fake",
      result: "connected",
    });
    expect(result(res).query.get("tab")).toBe("accounts");
    expect(res.headers.get("set-cookie")).toMatch(new RegExp(`^${CONNECT_COOKIE}=;.*Max-Age=0`));
    expect(fake.calls).toEqual([
      { code: "the-code", redirectUri: `${BASE}/api/connections/fake/callback` },
    ]);

    const [row] = await database.db.select().from(connection);
    expect(row).toMatchObject({ userId: pat, provider: "fake", subject: "fsq-1", name: "Pat" });
    expect(row?.token).not.toContain("token-1");
    expect(await connections.token(pat, "fake")).toBe("token-1");
    expect(await connections.token(sam, "fake")).toBeNull();
  });

  it("lists connections without tokens", async () => {
    await finish(pat, begin(pat));
    const list = await connections.list(pat);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ provider: "fake", subject: "fsq-1", name: "Pat" });
    expect(list[0]).not.toHaveProperty("token");
    const everyone = await connections.connected("fake");
    expect(everyone.map((c) => c.userId)).toEqual([pat]);
    expect(everyone[0]).not.toHaveProperty("token");
  });

  it("sends an unsafe next back to /", async () => {
    const res = await finish(pat, begin(pat, "//evil.example/steal"));
    expect(result(res)).toMatchObject({ path: "/", result: "connected" });
  });

  it("refuses a forged or tampered state as invalid, without calling the provider", async () => {
    const flow = begin(pat);
    const [payload] = flow.state.split(".");
    const forged = { ...flow, state: `${payload}.AAAA` };
    expect(result(await finish(pat, forged)).result).toBe("invalid");
    const other = { ...flow, state: "garbage" };
    expect(result(await finish(pat, other)).result).toBe("invalid");
    const missing = await connections.callback(
      new Request(`${BASE}/api/connections/fake/callback?code=x`),
      pat,
    );
    expect(result(missing)).toMatchObject({ path: "/", result: "invalid" });
    expect(fake.calls).toEqual([]);
  });

  it("refuses a state signed with another secret", async () => {
    const flow = begin(pat, "/", build({ secret: "a-different-secret-entirely-1234" }));
    expect(result(await finish(pat, flow)).result).toBe("invalid");
  });

  it("refuses an expired flow", async () => {
    const flow = begin(pat);
    clock += 10 * 60 * 1000;
    expect(result(await finish(pat, flow)).result).toBe("expired");
    expect(fake.calls).toEqual([]);
  });

  it("refuses a flow this browser did not start (no cookie, or another flow's cookie)", async () => {
    const flow = begin(pat);
    expect(result(await finish(pat, { ...flow, cookie: "" })).result).toBe("expired");
    const another = begin(pat);
    expect(result(await finish(pat, { ...flow, cookie: another.cookie })).result).toBe("expired");
    expect(fake.calls).toEqual([]);
  });

  it("refuses when signed out or signed in as someone else", async () => {
    const flow = begin(pat);
    expect(result(await finish(null, flow)).result).toBe("wrong_user");
    expect(result(await finish(sam, flow)).result).toBe("wrong_user");
    expect(await database.db.select().from(connection)).toEqual([]);
  });

  it("reports a decline at the provider as denied", async () => {
    const res = await finish(pat, begin(pat), { error: "access_denied" });
    expect(result(res).result).toBe("denied");
    expect(fake.calls).toEqual([]);
  });

  it("reports a failed exchange as exchange and logs no code or token", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    fake.answers(async () => {
      throw new Error("provider said no");
    });
    const res = await finish(pat, begin(pat));
    expect(result(res).result).toBe("exchange");
    expect(error).toHaveBeenCalledTimes(1);
    expect(String(error.mock.calls[0]?.[0])).not.toContain("the-code");
    expect(await database.db.select().from(connection)).toEqual([]);
  });

  it("refuses an account already connected to someone else as taken", async () => {
    await finish(pat, begin(pat));
    const res = await finish(sam, begin(sam));
    expect(result(res).result).toBe("taken");
    const rows = await database.db.select().from(connection);
    expect(rows.map((r) => r.userId)).toEqual([pat]);
    expect(await connections.token(pat, "fake")).toBe("token-1");
  });

  it("reconnecting replaces the token and account, keeping one row", async () => {
    await finish(pat, begin(pat));
    fake.answers(async () => ({ token: "token-2", subject: "fsq-2", name: "Pat B" }));
    expect(result(await finish(pat, begin(pat))).result).toBe("connected");
    const rows = await database.db.select().from(connection);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ subject: "fsq-2", name: "Pat B" });
    expect(await connections.token(pat, "fake")).toBe("token-2");
  });

  it("disconnect forgets the token", async () => {
    await finish(pat, begin(pat));
    expect(await connections.disconnect(pat, "fake")).toBe(true);
    expect(await connections.token(pat, "fake")).toBeNull();
    expect(await connections.disconnect(pat, "fake")).toBe(false);
  });

  it("removing a person removes their connections", async () => {
    await finish(sam, begin(sam));
    await database.db.delete(appUser).where(eq(appUser.id, sam));
    expect(await database.db.select().from(connection).where(eq(connection.userId, sam))).toEqual(
      [],
    );
  });

  it("never creates a user", async () => {
    const before = await users();
    await finish(pat, begin(pat));
    expect(await users()).toEqual(before);
  });
});
