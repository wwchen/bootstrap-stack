import { describe, expect, it } from "vitest";
import type { Env } from "../src/cli/context.ts";
import { runCli } from "../src/cli/index.ts";
import { fakeCli, hostOf } from "./helpers/fake-cli.ts";

const LOCAL = { DATABASE_URL: "postgres://u:p@127.0.0.1:5432/app" };

function withAuth(
  add: (email: string, role?: string) => Promise<unknown>,
  opts: Parameters<typeof fakeCli>[0] = { env: LOCAL },
) {
  const t = fakeCli(opts);
  const imported: string[] = [];
  /** DATABASE_URL as the app's modules would read it, at the moment auth.ts is imported. */
  const databaseUrls: (string | undefined)[] = [];
  t.deps.importModule = async (specifier) => {
    imported.push(specifier);
    databaseUrls.push(t.deps.env.DATABASE_URL);
    return { auth: { users: { add } } };
  };
  return { ...t, imported, databaseUrls };
}

describe("stack user:create", () => {
  it("adds a user through the app's auth module", async () => {
    const added: unknown[][] = [];
    const t = withAuth(async (...args) => {
      added.push(args);
      return { email: "a@b.co", role: "user" };
    });
    expect(await runCli(["user:create", "a@b.co"], t.deps)).toBe(0);
    expect(added).toEqual([["a@b.co", "user"]]);
    expect(t.imported).toEqual(["file:///app/src/lib/auth.ts"]);
    expect(t.out.join("\n")).toContain("a@b.co");
  });

  it("--admin adds an admin, wherever it appears", async () => {
    const added: unknown[][] = [];
    const t = withAuth(async (...args) => {
      added.push(args);
      return { email: "a@b.co", role: "admin" };
    });
    expect(await runCli(["user:create", "--admin", "a@b.co"], t.deps)).toBe(0);
    expect(added).toEqual([["a@b.co", "admin"]]);
  });

  it("reports a duplicate as a clear failure", async () => {
    const t = withAuth(async () => {
      throw Object.assign(new Error("A user with the email a@b.co already exists"), {
        name: "DuplicateUserError",
      });
    });
    expect(await runCli(["user:create", "a@b.co"], t.deps)).toBe(1);
    expect(t.err.join("\n")).toContain("already exists");
  });

  it("needs an email", async () => {
    const t = withAuth(async () => ({}));
    expect(await runCli(["user:create", "--admin"], t.deps)).toBe(2);
    expect(t.err.join("\n")).toContain("usage");
    expect(t.imported).toEqual([]);
  });

  // The documented dev setup has no DATABASE_URL anywhere: `stack with-neon` supplies it. So
  // user:create finds your dev branch the same way, and adds the user where `pnpm dev` looks.
  it("with no DATABASE_URL or ENV_FILE, adds the user on your Neon dev branch", async () => {
    const t = withAuth(async () => ({ email: "a@b.co" }), { branches: ["production", "dev/wc"] });
    expect(await runCli(["user:create", "a@b.co"], t.deps)).toBe(0);
    expect(t.databaseUrls[0]).toContain(hostOf("dev/wc", true));
    expect(t.deps.env.PRODUCTION_DATABASE_HOST).toBe(hostOf("production", false));
    expect(t.err.join("\n")).toContain("[neon] dev/wc");
  });

  it.each(["seed", "seed-next", "preview", "production", "main"])(
    "refuses NEON_DEV_BRANCH=%s, a shared branch or production, adding no one",
    async (name) => {
      const added: unknown[] = [];
      const t = withAuth(async (email) => added.push(email), {
        branches: ["main", "seed", "preview", "production"],
        defaultBranch: "main",
        env: { NEON_DEV_BRANCH: name },
      });
      expect(await runCli(["user:create", "a@b.co"], t.deps)).not.toBe(0);
      expect(t.err.join("\n")).toContain(`${name} is`);
      expect(t.imported).toEqual([]);
      expect(added).toEqual([]);
    },
  );

  it("points at dev-setup when there is no dev branch yet", async () => {
    const t = withAuth(async () => ({ email: "a@b.co" }), { branches: ["production"] });
    expect(await runCli(["user:create", "a@b.co"], t.deps)).toBe(1);
    expect(t.err.join("\n")).toContain("stack dev-setup");
    expect(t.imported).toEqual([]);
  });

  it("uses DATABASE_URL or ENV_FILE when either is set, without asking Neon", async () => {
    for (const env of [LOCAL, { ENV_FILE: "/nonexistent/.env.production" }]) {
      const t = withAuth(async () => ({ email: "a@b.co" }), { env });
      await runCli(["user:create", "a@b.co"], t.deps);
      expect(t.calls.filter((c) => c.command === "neon")).toEqual([]);
    }
  });

  // A preview runs on the shared `preview` branch, which holds only the seed's fake users, and an
  // unknown email gets no link: a developer adds their own email there to sign in on a preview.
  describe("--preview", () => {
    const SHARED = ["production", "seed", "preview", "dev/wc"];

    it("adds the user on the shared preview branch, not your dev branch", async () => {
      const added: unknown[][] = [];
      const t = withAuth(
        async (...args) => {
          added.push(args);
          return { email: "me@example.com" };
        },
        { branches: SHARED },
      );
      expect(await runCli(["user:create", "--preview", "me@example.com", "--admin"], t.deps)).toBe(
        0,
      );
      expect(added).toEqual([["me@example.com", "admin"]]);
      expect(t.databaseUrls[0]).toContain(hostOf("preview", true));
      expect(t.deps.env.DATABASE_URL_UNPOOLED).toContain(hostOf("preview", false));
      expect(t.deps.env.PRODUCTION_DATABASE_HOST).toBe(hostOf("production", false));
      expect(t.err.join("\n")).toContain("[neon] preview");
      expect(t.out.join("\n")).toContain("stack neon reset-preview");
    });

    it("ignores NEON_DEV_BRANCH", async () => {
      const t = withAuth(async () => ({ email: "me@example.com" }), {
        branches: SHARED,
        env: { NEON_DEV_BRANCH: "dev/other" },
      });
      expect(await runCli(["user:create", "me@example.com", "--preview"], t.deps)).toBe(0);
      expect(t.databaseUrls[0]).toContain(hostOf("preview", true));
    });

    it("refuses when DATABASE_URL or ENV_FILE also names a database, adding no one", async () => {
      for (const env of [LOCAL, { ENV_FILE: "/nonexistent/.env.production" }]) {
        const t = withAuth(async () => ({ email: "me@example.com" }), { env, branches: SHARED });
        expect(await runCli(["user:create", "me@example.com", "--preview"], t.deps)).toBe(1);
        expect(t.err.join("\n")).toContain("unset DATABASE_URL and ENV_FILE");
        expect(t.imported).toEqual([]);
      }
    });

    it("points at reset-preview when there is no preview branch yet", async () => {
      const t = withAuth(async () => ({ email: "me@example.com" }), {
        branches: ["production", "seed"],
      });
      expect(await runCli(["user:create", "me@example.com", "--preview"], t.deps)).toBe(1);
      expect(t.err.join("\n")).toContain("stack neon reset-preview");
      expect(t.imported).toEqual([]);
    });

    it("refuses a preview branch that is production's endpoint", async () => {
      const t = withAuth(async () => ({ email: "me@example.com" }), {
        branches: SHARED,
        asProduction: ["preview"],
      });
      expect(await runCli(["user:create", "me@example.com", "--preview"], t.deps)).toBe(1);
      expect(t.err.join("\n")).toContain("production's database");
      expect(t.imported).toEqual([]);
    });

    it("refuses a preview branch that is the default branch", async () => {
      const t = withAuth(async () => ({ email: "me@example.com" }), {
        branches: ["preview", "seed"],
        defaultBranch: "preview",
      });
      expect(await runCli(["user:create", "me@example.com", "--preview"], t.deps)).toBe(1);
      expect(t.err.join("\n")).toContain("production's database");
      expect(t.imported).toEqual([]);
    });

    it("refuses a second email in the arguments", async () => {
      const t = withAuth(async () => ({}), { branches: SHARED });
      expect(await runCli(["user:create", "a@b.co", "c@d.co", "--preview"], t.deps)).toBe(2);
      expect(t.err.join("\n")).toContain("usage");
      expect(t.imported).toEqual([]);
    });
  });

  it("fails clearly when the app has no auth export", async () => {
    const t = fakeCli({ env: LOCAL });
    t.deps.importModule = async () => ({});
    expect(await runCli(["user:create", "a@b.co"], t.deps)).toBe(1);
    expect(t.err.join("\n")).toContain("src/lib/auth.ts");
  });
});

describe("stack user:role", () => {
  type Row = { id: string; email: string; role: "admin" | "user" };
  /** An app whose `auth.users` keeps these rows and enforces the last-admin rule, as setRole does. */
  function withUsers(rows: Row[], opts: { env?: Env; branches?: string[] } = { env: LOCAL }) {
    const t = fakeCli(opts);
    const imported: string[] = [];
    const setRoles: unknown[][] = [];
    const users = {
      list: async () => rows.map((r) => ({ ...r, name: null, createdAt: new Date(0) })),
      setRole: async (id: string, role: "admin" | "user") => {
        setRoles.push([id, role]);
        const row = rows.find((r) => r.id === id);
        if (!row) throw Object.assign(new Error("User not found"), { name: "UserNotFoundError" });
        if (
          row.role === "admin" &&
          role === "user" &&
          rows.filter((r) => r.role === "admin").length <= 1
        ) {
          throw Object.assign(new Error("There must be at least one admin"), {
            name: "LastAdminError",
          });
        }
        row.role = role;
      },
    };
    t.deps.importModule = async (specifier) => {
      imported.push(specifier);
      return { auth: { users } };
    };
    return { ...t, rows, imported, setRoles };
  }
  const people = (): Row[] => [
    { id: "u1", email: "admin@example.com", role: "admin" },
    { id: "u2", email: "member@example.com", role: "user" },
  ];

  it("makes a user an admin, matching the email as it is stored", async () => {
    const t = withUsers(people());
    expect(await runCli(["user:role", "  Member@Example.com ", "admin"], t.deps)).toBe(0);
    expect(t.setRoles).toEqual([["u2", "admin"]]);
    expect(t.imported).toEqual(["file:///app/src/lib/auth.ts"]);
    expect(t.out.join("\n")).toContain("member@example.com is now an admin");
  });

  it("makes an admin a user when another admin remains", async () => {
    const rows = people();
    rows[1] = { ...(rows[1] as Row), role: "admin" };
    const t = withUsers(rows);
    expect(await runCli(["user:role", "admin@example.com", "user"], t.deps)).toBe(0);
    expect(t.rows[0]?.role).toBe("user");
  });

  it("surfaces the last-admin refusal, changing nothing", async () => {
    const t = withUsers(people());
    expect(await runCli(["user:role", "admin@example.com", "user"], t.deps)).toBe(1);
    expect(t.err.join("\n")).toContain("There must be at least one admin");
    expect(t.rows[0]?.role).toBe("admin");
  });

  it("fails clearly on an unknown email", async () => {
    const t = withUsers(people());
    expect(await runCli(["user:role", "nobody@example.com", "admin"], t.deps)).toBe(1);
    expect(t.err.join("\n")).toContain("no user with the email nobody@example.com");
    expect(t.setRoles).toEqual([]);
  });

  it("says so when the role is already the one asked for", async () => {
    const t = withUsers(people());
    expect(await runCli(["user:role", "admin@example.com", "admin"], t.deps)).toBe(0);
    expect(t.out.join("\n")).toContain("already an admin");
    expect(t.setRoles).toEqual([]);
  });

  it.each([[["a@b.co"]], [["a@b.co", "owner"]], [[]], [["a@b.co", "admin", "extra"]]])(
    "needs an email and admin or user: %j",
    async (args) => {
      const t = withUsers(people());
      expect(await runCli(["user:role", ...args], t.deps)).toBe(2);
      expect(t.err.join("\n")).toContain("usage: stack user:role");
      expect(t.imported).toEqual([]);
    },
  );

  it("works on your Neon dev branch when nothing else names a database", async () => {
    const t = withUsers(people(), { branches: ["production", "dev/wc"] });
    expect(await runCli(["user:role", "member@example.com", "admin"], t.deps)).toBe(0);
    expect(t.deps.env.DATABASE_URL).toContain(hostOf("dev/wc", true));
  });

  it("refuses a dev branch name that is production, changing no one", async () => {
    const t = withUsers(people(), { env: { NEON_DEV_BRANCH: "production" } });
    expect(await runCli(["user:role", "member@example.com", "admin"], t.deps)).toBe(1);
    expect(t.imported).toEqual([]);
  });

  it("--preview changes the role on the shared preview branch", async () => {
    const t = withUsers(people(), { branches: ["production", "seed", "preview"] });
    expect(await runCli(["user:role", "member@example.com", "--preview", "admin"], t.deps)).toBe(0);
    expect(t.setRoles).toEqual([["u2", "admin"]]);
    expect(t.deps.env.DATABASE_URL).toContain(hostOf("preview", true));
  });

  it("uses ENV_FILE, the production opt-in, without asking Neon", async () => {
    const t = withUsers(people(), { env: { ENV_FILE: "/nonexistent/.env.production-admin" } });
    await runCli(["user:role", "member@example.com", "admin"], t.deps);
    expect(t.calls.filter((c) => c.command === "neon")).toEqual([]);
  });
});
