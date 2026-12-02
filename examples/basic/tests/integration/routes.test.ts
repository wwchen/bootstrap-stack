import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { startTestDatabase, type TestDatabase } from "@wwchen/stack/db/testing";
import { inServerAction, thrownBy } from "@wwchen/stack/testing/next";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";

const root = fileURLToPath(new URL("../..", import.meta.url));
const stackBin = join(root, "node_modules", "@wwchen", "stack", "dist", "cli", "index.js");

beforeEach(() => {
  // Each test imports the app's modules afresh, after its own mocks and variables are in place.
  vi.resetModules();
});

afterEach(() => {
  vi.doUnmock("@/lib/db");
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("GET /api/health", () => {
  it("answers 200 { ok: true } without a token, and never touches the database", async () => {
    const touched: string[] = [];
    const db = new Proxy(
      {},
      {
        get(_target, key) {
          touched.push(String(key));
          throw new Error("the health route touched the database");
        },
      },
    );
    vi.doMock("@/lib/db", () => ({ db }));
    const { GET } = await import("@/app/api/health/route");

    const response = await GET(new Request("http://localhost:3000/api/health"));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    expect(touched).toEqual([]);
  });
});

describe("GET|HEAD /api/cron/[job]", () => {
  /** The route, and the app's first job: whatever `src/jobs.ts` names it. */
  async function load() {
    const { jobs } = await import("@/jobs");
    const job = Object.keys(jobs)[0] ?? "none";
    const route = await import("@/app/api/cron/[job]/route");
    const call = (method: "GET" | "HEAD", authorization?: string) =>
      route[method](
        new Request(`http://localhost:3000/api/cron/${job}`, {
          method,
          headers: authorization ? { authorization } : {},
        }),
        { params: Promise.resolve({ job }) },
      );
    return { call };
  }

  it("refuses every call while CRON_SECRET is unset", async () => {
    vi.stubEnv("CRON_SECRET", "");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { call } = await load();

    for (const authorization of [undefined, "Bearer ", "Bearer undefined"]) {
      const response = await call("GET", authorization);
      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({
        error: { code: "unauthenticated", message: "Invalid cron credentials." },
      });
    }
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("CRON_SECRET not set"));
  });

  it("answers HEAD, an uptime monitor's default, as GET does but with no body", async () => {
    vi.stubEnv("CRON_SECRET", "");
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { call } = await load();
    const response = await call("HEAD");
    expect(response.status).toBe(401);
    expect(await response.text()).toBe("");
  });
});

describe("the sign-in action", () => {
  let database: TestDatabase<typeof schema>;
  let sinkDir: string;

  beforeAll(async () => {
    database = await startTestDatabase({ schema, migrationsFolder: join(root, "drizzle") });
    sinkDir = mkdtempSync(join(tmpdir(), "sign-in-"));
  });

  afterAll(async () => {
    rmSync(sinkDir, { recursive: true, force: true });
    await database.stop();
  });

  afterEach(async () => {
    await database.db.delete(schema.appUser);
  });

  /** The app's actions and auth over the throwaway database, with a fresh mail sink. */
  async function load() {
    const sink = join(sinkDir, `${crypto.randomUUID()}.log`);
    vi.stubEnv("MAGIC_LINK_SINK_PATH", sink);
    vi.doMock("@/lib/db", () => ({ db: database.db }));
    const actions = await import("@/app/(auth)/actions");
    const { auth } = await import("@/lib/auth");
    return { sink, actions, auth };
  }

  function form(email: string): FormData {
    const data = new FormData();
    data.set("email", email);
    data.set("next", "/");
    return data;
  }

  async function submit(action: () => Promise<void>): Promise<string> {
    const { result } = await inServerAction({ "x-forwarded-for": "203.0.113.7" }, () =>
      thrownBy(action),
    );
    return result;
  }

  it("answers an unknown address with ok, sends nothing and creates no user", async () => {
    const { sink, actions } = await load();

    expect(await submit(() => actions.requestMagicLink(form("nobody@example.com")))).toBe(
      "redirect:/sign-in?sent=1&next=%2F",
    );
    expect(existsSync(sink)).toBe(false);
    expect(await database.db.select().from(schema.appUser)).toEqual([]);
  });

  it("answers an added address the same way, and mails it one link", async () => {
    const { sink, actions, auth } = await load();
    await auth.users.add("someone@example.com");

    expect(await submit(() => actions.requestMagicLink(form("Someone@Example.com ")))).toBe(
      "redirect:/sign-in?sent=1&next=%2F",
    );
    expect(readFileSync(sink, "utf8").trim().split("\n")).toHaveLength(1);
  });
});

describe("stack sync-blocks --check", () => {
  it("finds this app's stack blocks current", () => {
    const result = spawnSync(process.execPath, [stackBin, "sync-blocks", "--check"], {
      cwd: root,
      encoding: "utf8",
    });

    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
  });
});
