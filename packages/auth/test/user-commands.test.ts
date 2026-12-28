import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import type { Env } from "@wwchen/stack";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { AuthUsers } from "../src/commands/users.ts";
import type { StackAuth } from "../src/index.ts";
import auth from "../src/stack.ts";
import type { AppUser, Role } from "../src/types.ts";
import { type AuthHarness, fixtureTables, startAuth } from "./helpers/auth.ts";
import { hostOf, neonContext } from "./helpers/neon.ts";

const LOCAL = { DATABASE_URL: "postgres://u:p@127.0.0.1:5432/app" };
/** Your dev branch's default name: `dev/<os user>`. */
const DEV = `dev/${userInfo().username}`;

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "auth-user-commands-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** An env file in the test's directory, for `ENV_FILE`. */
function envFile(name: string, text = ""): string {
  const path = join(dir, name);
  writeFileSync(path, text);
  return path;
}

/**
 * The auth package composed around an app whose auth object has `users` (none when undefined), in a context whose `exec` plays the Neon CLI. `run` does what the `stack` host does once it has picked the command: loads it, then runs it with the context. A refusal rejects with its message, which the host prints before exiting 1.
 */
function app(
  users: Partial<StackAuth["users"]> | undefined,
  opts: Parameters<typeof neonContext>[0] = { env: LOCAL },
) {
  const t = neonContext({ cwd: dir, ...opts });
  /** DATABASE_URL as the app's modules would read it, each time the auth object is loaded. */
  const databaseUrls: (string | undefined)[] = [];
  const composed = auth({
    auth: async () => {
      databaseUrls.push(t.ctx.env.DATABASE_URL);
      return (users === undefined ? {} : { users }) as AuthUsers;
    },
  });
  t.ctx.packages = [composed];
  const run = async (name: keyof typeof composed.commands, args: string[]) =>
    (await composed.commands[name]())(t.ctx, args);
  return { ...t, databaseUrls, run };
}

const neonCalls = (t: { calls: { command: string }[] }) =>
  t.calls.filter((c) => c.command === "neon");

describe("stack user:create", () => {
  /** An app whose `users.add` records its arguments and answers `user`. */
  function adding(user: Partial<AppUser>, opts?: Parameters<typeof app>[1]) {
    const added: unknown[][] = [];
    const t = app(
      {
        add: async (...args: unknown[]) => {
          added.push(args);
          return user as AppUser;
        },
      },
      opts,
    );
    return { ...t, added };
  }

  it("adds a user through the app's auth object", async () => {
    const t = adding({ email: "a@b.co", role: "user" });
    expect(await t.run("user:create", ["a@b.co"])).toBe(0);
    expect(t.added).toEqual([["a@b.co", "user"]]);
    expect(t.databaseUrls).toEqual([LOCAL.DATABASE_URL]);
    expect(t.out.join("\n")).toContain("created a@b.co. They can sign in now.");
  });

  it("--admin adds an admin, wherever it appears", async () => {
    const t = adding({ email: "a@b.co", role: "admin" });
    expect(await t.run("user:create", ["--admin", "a@b.co"])).toBe(0);
    expect(t.added).toEqual([["a@b.co", "admin"]]);
    expect(t.out.join("\n")).toContain("created a@b.co as an admin.");
  });

  it("reports a duplicate as a clear failure", async () => {
    const t = app({
      add: async () => {
        throw Object.assign(new Error("A user with the email a@b.co already exists"), {
          name: "DuplicateUserError",
        });
      },
    });
    await expect(t.run("user:create", ["a@b.co"])).rejects.toThrow(
      "A user with the email a@b.co already exists. Nothing changed.",
    );
  });

  it("needs an email", async () => {
    const t = adding({});
    expect(await t.run("user:create", ["--admin"])).toBe(2);
    expect(t.err.join("\n")).toContain("usage: stack user:create <email> [--admin] [--preview]");
    expect(t.databaseUrls).toEqual([]);
  });

  // The documented dev setup has no DATABASE_URL anywhere: `stack with-neon` supplies it. So user:create finds your dev branch the same way, and adds the user where `pnpm dev` looks.
  it("with no DATABASE_URL or ENV_FILE, adds the user on your Neon dev branch", async () => {
    const t = adding({ email: "a@b.co" }, { branches: ["production", DEV] });
    expect(await t.run("user:create", ["a@b.co"])).toBe(0);
    expect(t.databaseUrls[0]).toContain(hostOf(DEV, true));
    expect(t.ctx.env.DATABASE_URL_UNPOOLED).toContain(hostOf(DEV, false));
    expect(t.ctx.env.PRODUCTION_DATABASE_HOST).toBe(hostOf("production", false));
    expect(t.err.join("\n")).toContain(`[neon] ${DEV}`);
  });

  // The branch's connection is what the app must use; `.env` fills in only what is still unset.
  it("loads .env after the branch, so the branch wins and .env fills the rest", async () => {
    envFile(".env", "DATABASE_URL=postgres://from-dotenv/app\nFROM_DOTENV=yes\n");
    const t = adding({ email: "a@b.co" }, { branches: ["production", DEV] });
    expect(await t.run("user:create", ["a@b.co"])).toBe(0);
    expect(t.databaseUrls[0]).toContain(hostOf(DEV, true));
    expect(t.ctx.env.FROM_DOTENV).toBe("yes");
  });

  it.each(["seed", "seed-next", "preview", "production", "main"])(
    "refuses NEON_DEV_BRANCH=%s, a shared branch or production, adding no one",
    async (name) => {
      const t = adding(
        { email: "a@b.co" },
        {
          branches: ["main", "seed", "preview", "production"],
          defaultBranch: "main",
          env: { NEON_DEV_BRANCH: name },
        },
      );
      await expect(t.run("user:create", ["a@b.co"])).rejects.toThrow(`${name} is`);
      expect(t.databaseUrls).toEqual([]);
      expect(t.added).toEqual([]);
    },
  );

  it("points at dev-setup when there is no dev branch yet", async () => {
    const t = adding({ email: "a@b.co" }, { branches: ["production"] });
    await expect(t.run("user:create", ["a@b.co"])).rejects.toThrow("stack dev-setup");
    expect(t.databaseUrls).toEqual([]);
  });

  it("uses DATABASE_URL or ENV_FILE when either is set, without asking Neon", async () => {
    const production = envFile(".env.production", "DATABASE_URL=postgres://prod-host/app\n");
    for (const env of [LOCAL, { ENV_FILE: production }] as Env[]) {
      const t = adding({ email: "a@b.co" }, { env });
      expect(await t.run("user:create", ["a@b.co"])).toBe(0);
      expect(neonCalls(t)).toEqual([]);
      expect(t.databaseUrls[0]).toBe(env.DATABASE_URL ?? "postgres://prod-host/app");
    }
  });

  // A preview runs on the shared `preview` branch, which holds only the seed's fake users, and an unknown email gets no link: a developer adds their own email there to sign in on a preview.
  describe("--preview", () => {
    const SHARED = ["production", "seed", "preview", DEV];

    it("adds the user on the shared preview branch, not your dev branch", async () => {
      const t = adding({ email: "me@example.com" }, { branches: SHARED });
      expect(await t.run("user:create", ["--preview", "me@example.com", "--admin"])).toBe(0);
      expect(t.added).toEqual([["me@example.com", "admin"]]);
      expect(t.databaseUrls[0]).toContain(hostOf("preview", true));
      expect(t.ctx.env.DATABASE_URL_UNPOOLED).toContain(hostOf("preview", false));
      expect(t.ctx.env.PRODUCTION_DATABASE_HOST).toBe(hostOf("production", false));
      expect(t.err.join("\n")).toContain("[neon] preview");
      expect(t.out.join("\n")).toContain(
        "created me@example.com as an admin on preview: sign in on a preview with a magic link. `stack neon reset-preview` drops it.",
      );
    });

    it("ignores NEON_DEV_BRANCH", async () => {
      const t = adding(
        { email: "me@example.com" },
        { branches: SHARED, env: { NEON_DEV_BRANCH: "dev/other" } },
      );
      expect(await t.run("user:create", ["me@example.com", "--preview"])).toBe(0);
      expect(t.databaseUrls[0]).toContain(hostOf("preview", true));
    });

    it("refuses when DATABASE_URL or ENV_FILE also names a database, adding no one", async () => {
      for (const env of [LOCAL, { ENV_FILE: envFile(".env.production") }] as Env[]) {
        const t = adding({ email: "me@example.com" }, { env, branches: SHARED });
        await expect(t.run("user:create", ["me@example.com", "--preview"])).rejects.toThrow(
          "unset DATABASE_URL and ENV_FILE",
        );
        expect(t.databaseUrls).toEqual([]);
      }
    });

    it("points at reset-preview when there is no preview branch yet", async () => {
      const t = adding({ email: "me@example.com" }, { branches: ["production", "seed"] });
      await expect(t.run("user:create", ["me@example.com", "--preview"])).rejects.toThrow(
        "stack neon reset-preview",
      );
      expect(t.databaseUrls).toEqual([]);
    });

    it("refuses a preview branch that is production's endpoint", async () => {
      const t = adding(
        { email: "me@example.com" },
        { branches: SHARED, asProduction: ["preview"] },
      );
      await expect(t.run("user:create", ["me@example.com", "--preview"])).rejects.toThrow(
        "production's database",
      );
      expect(t.databaseUrls).toEqual([]);
    });

    it("refuses a preview branch that is the default branch", async () => {
      const t = adding(
        { email: "me@example.com" },
        { branches: ["preview", "seed"], defaultBranch: "preview" },
      );
      await expect(t.run("user:create", ["me@example.com", "--preview"])).rejects.toThrow(
        "production's database",
      );
      expect(t.databaseUrls).toEqual([]);
    });

    it("refuses a second email in the arguments", async () => {
      const t = adding({}, { branches: SHARED });
      expect(await t.run("user:create", ["a@b.co", "c@d.co", "--preview"])).toBe(2);
      expect(t.err.join("\n")).toContain("usage");
      expect(t.databaseUrls).toEqual([]);
    });
  });

  it("fails clearly when the auth loader returns no auth object", async () => {
    const t = app(undefined);
    await expect(t.run("user:create", ["a@b.co"])).rejects.toThrow(
      "stack.config.ts: the `auth` setting must load a StackAuth.",
    );
  });
});

describe("stack user:role", () => {
  type Row = { id: string; email: string; role: Role };
  /** An app whose `auth.users` keeps these rows and enforces the last-admin rule, as setRole does. */
  function withUsers(rows: Row[], opts: Parameters<typeof app>[1] = { env: LOCAL }) {
    const setRoles: unknown[][] = [];
    const t = app(
      {
        list: async () => rows.map((r) => ({ ...r, name: null, createdAt: new Date(0) })),
        setRole: async (id: string, role: Role) => {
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
      },
      opts,
    );
    return { ...t, rows, setRoles };
  }
  const people = (): Row[] => [
    { id: "u1", email: "admin@example.com", role: "admin" },
    { id: "u2", email: "member@example.com", role: "user" },
  ];

  it("makes a user an admin, matching the email as it is stored", async () => {
    const t = withUsers(people());
    expect(await t.run("user:role", ["  Member@Example.com ", "admin"])).toBe(0);
    expect(t.setRoles).toEqual([["u2", "admin"]]);
    expect(t.databaseUrls).toEqual([LOCAL.DATABASE_URL]);
    expect(t.out.join("\n")).toContain("member@example.com is now an admin");
  });

  it("makes an admin a user when another admin remains", async () => {
    const rows = people();
    rows[1] = { ...(rows[1] as Row), role: "admin" };
    const t = withUsers(rows);
    expect(await t.run("user:role", ["admin@example.com", "user"])).toBe(0);
    expect(t.rows[0]?.role).toBe("user");
    expect(t.out.join("\n")).toContain("admin@example.com is now a user");
  });

  it("surfaces the last-admin refusal, changing nothing", async () => {
    const t = withUsers(people());
    await expect(t.run("user:role", ["admin@example.com", "user"])).rejects.toThrow(
      "There must be at least one admin: admin@example.com is the only admin. Make someone else an admin first. Nothing changed.",
    );
    expect(t.rows[0]?.role).toBe("admin");
  });

  it("fails clearly on an unknown email", async () => {
    const t = withUsers(people());
    await expect(t.run("user:role", ["nobody@example.com", "admin"])).rejects.toThrow(
      "no user with the email nobody@example.com",
    );
    expect(t.setRoles).toEqual([]);
  });

  it("says so when the role is already the one asked for", async () => {
    const t = withUsers(people());
    expect(await t.run("user:role", ["admin@example.com", "admin"])).toBe(0);
    expect(t.out.join("\n")).toContain("already an admin");
    expect(t.setRoles).toEqual([]);
  });

  it.each([[["a@b.co"]], [["a@b.co", "owner"]], [[]], [["a@b.co", "admin", "extra"]]])(
    "needs an email and admin or user: %j",
    async (args) => {
      const t = withUsers(people());
      expect(await t.run("user:role", args)).toBe(2);
      expect(t.err.join("\n")).toContain("usage: stack user:role");
      expect(t.databaseUrls).toEqual([]);
    },
  );

  it("works on your Neon dev branch when nothing else names a database", async () => {
    const t = withUsers(people(), { branches: ["production", DEV] });
    expect(await t.run("user:role", ["member@example.com", "admin"])).toBe(0);
    expect(t.ctx.env.DATABASE_URL).toContain(hostOf(DEV, true));
  });

  it("refuses a dev branch name that is production, changing no one", async () => {
    const t = withUsers(people(), { env: { NEON_DEV_BRANCH: "production" } });
    await expect(t.run("user:role", ["member@example.com", "admin"])).rejects.toThrow(
      "production is production, not a dev branch",
    );
    expect(t.databaseUrls).toEqual([]);
  });

  it("--preview changes the role on the shared preview branch", async () => {
    const t = withUsers(people(), { branches: ["production", "seed", "preview"] });
    expect(await t.run("user:role", ["member@example.com", "--preview", "admin"])).toBe(0);
    expect(t.setRoles).toEqual([["u2", "admin"]]);
    expect(t.ctx.env.DATABASE_URL).toContain(hostOf("preview", true));
  });

  it("uses ENV_FILE, the production opt-in, without asking Neon", async () => {
    const env = { ENV_FILE: envFile(".env.production-admin") };
    const t = withUsers(people(), { env });
    expect(await t.run("user:role", ["member@example.com", "admin"])).toBe(0);
    expect(neonCalls(t)).toEqual([]);
  });

  it("fails clearly when the auth loader returns no auth object", async () => {
    const t = app(undefined);
    await expect(t.run("user:role", ["a@b.co", "admin"])).rejects.toThrow(
      "stack.config.ts: the `auth` setting must load a StackAuth.",
    );
  });
});

describe("stack user:remove", () => {
  type Row = { id: string; email: string; role: Role };
  /** An app whose `auth.users` keeps these rows and enforces the last-admin rule, as remove does. */
  function withUsers(rows: Row[], opts: Parameters<typeof app>[1] = { env: LOCAL }) {
    const removed: string[] = [];
    const t = app(
      {
        list: async () => rows.map((r) => ({ ...r, name: null, createdAt: new Date(0) })),
        remove: async (id: string) => {
          removed.push(id);
          const at = rows.findIndex((r) => r.id === id);
          const row = rows[at];
          if (!row) throw Object.assign(new Error("User not found"), { name: "UserNotFoundError" });
          if (row.role === "admin" && rows.filter((r) => r.role === "admin").length <= 1) {
            throw Object.assign(new Error("There must be at least one admin"), {
              name: "LastAdminError",
            });
          }
          rows.splice(at, 1);
        },
      },
      opts,
    );
    return { ...t, rows, removed };
  }
  const people = (): Row[] => [
    { id: "u1", email: "admin@example.com", role: "admin" },
    { id: "u2", email: "member@example.com", role: "user" },
  ];

  it("removes the user with that email, matched as it is stored", async () => {
    const t = withUsers(people());
    expect(await t.run("user:remove", ["  Member@Example.com "])).toBe(0);
    expect(t.removed).toEqual(["u2"]);
    expect(t.rows.map((r) => r.email)).toEqual(["admin@example.com"]);
    expect(t.databaseUrls).toEqual([LOCAL.DATABASE_URL]);
    expect(t.out.join("\n")).toContain(
      "removed member@example.com, with their sessions and linked accounts.",
    );
  });

  it("fails clearly on an unknown email, removing no one", async () => {
    const t = withUsers(people());
    await expect(t.run("user:remove", ["nobody@example.com"])).rejects.toThrow(
      "no user with the email nobody@example.com. Nothing changed.",
    );
    expect(t.removed).toEqual([]);
    expect(t.rows).toHaveLength(2);
  });

  it("surfaces the last-admin refusal, removing no one", async () => {
    const t = withUsers(people());
    await expect(t.run("user:remove", ["admin@example.com"])).rejects.toThrow(
      "There must be at least one admin: admin@example.com is the only admin. Make someone else an admin first. Nothing changed.",
    );
    expect(t.rows).toHaveLength(2);
  });

  it.each([[[]], [["a@b.co", "extra"]], [["--preview"]]])(
    "needs exactly one email: %j",
    async (args) => {
      const t = withUsers(people());
      expect(await t.run("user:remove", args)).toBe(2);
      expect(t.err.join("\n")).toContain("usage: stack user:remove <email> [--preview]");
      expect(t.databaseUrls).toEqual([]);
    },
  );

  it("--preview removes on the shared preview branch", async () => {
    const t = withUsers(people(), { branches: ["production", "seed", "preview"] });
    expect(await t.run("user:remove", ["member@example.com", "--preview"])).toBe(0);
    expect(t.removed).toEqual(["u2"]);
    expect(t.ctx.env.DATABASE_URL).toContain(hostOf("preview", true));
  });

  it("fails clearly when the auth loader returns no auth object", async () => {
    const t = app(undefined);
    await expect(t.run("user:remove", ["a@b.co"])).rejects.toThrow(
      "stack.config.ts: the `auth` setting must load a StackAuth.",
    );
  });
});

describe("stack user:first-admin", () => {
  let h: AuthHarness;
  beforeAll(async () => {
    h = await startAuth();
  });
  afterAll(() => h.stop());
  beforeEach(async () => {
    await h.database.db.delete(fixtureTables.appUser);
  });

  type Users = StackAuth["users"];
  const HAS_ADMIN = "There is an admin already. Nothing changed.";
  /** Everyone in the database, as "email role". */
  const people = async () =>
    (await h.provider.users.list()).map(({ email, role }) => `${email} ${role}`);
  /** The app over the suite's database, with `over` in place of some of its users' methods. */
  const real = (over: Partial<Users> = {}) => app({ ...h.provider.users, ...over });

  it("makes the first admin, adding the user", async () => {
    await h.provider.users.add("member@example.com");
    const undo = () => Promise.reject(new Error("nothing is to be undone"));
    const t = real({ remove: undo, setRole: undo });
    expect(await t.run("user:first-admin", [" You@Example.com "])).toBe(0);
    expect(await people()).toEqual(["member@example.com user", "you@example.com admin"]);
    expect(t.out).toEqual(["you@example.com is the first admin. They can sign in now."]);
    expect(t.databaseUrls).toEqual([LOCAL.DATABASE_URL]);
  });

  it("makes a user who is there the first admin", async () => {
    const { id } = await h.provider.users.add("you@example.com");
    const t = real();
    expect(await t.run("user:first-admin", ["You@Example.com"])).toBe(0);
    expect(await h.provider.users.list()).toMatchObject([{ id, role: "admin" }]);
    expect(t.out).toEqual(["you@example.com is the first admin. They can sign in now."]);
  });

  it("changes nothing when there is an admin", async () => {
    await h.provider.users.add("boss@example.com", "admin");
    await h.provider.users.add("member@example.com");
    // One who is not there, one who is, and the admin.
    for (const email of ["you@example.com", "member@example.com", "boss@example.com"]) {
      const t = real();
      expect(await t.run("user:first-admin", [email])).toBe(0);
      expect(await people()).toEqual(["boss@example.com admin", "member@example.com user"]);
      expect(t.out).toEqual([HAS_ADMIN]);
      expect(t.err).toEqual([]);
    }
  });

  it("leaves everyone as they were when someone else becomes an admin meanwhile", async () => {
    const { users } = h.provider;
    const other = () => users.add("boss@example.com", "admin");
    const adding = real({
      add: async (...args) => {
        await other();
        return users.add(...args);
      },
    });
    expect(await adding.run("user:first-admin", ["you@example.com"])).toBe(0);
    expect(await people()).toEqual(["boss@example.com admin"]);
    expect(adding.out).toEqual([HAS_ADMIN]);

    await h.database.db.delete(fixtureTables.appUser);
    await users.add("you@example.com");
    let first = true;
    const changing = real({
      setRole: async (...args) => {
        if (first) await other();
        first = false;
        return users.setRole(...args);
      },
    });
    expect(await changing.run("user:first-admin", ["you@example.com"])).toBe(0);
    expect(await people()).toEqual(["you@example.com user", "boss@example.com admin"]);
    expect(changing.out).toEqual([HAS_ADMIN]);
  });

  it("leaves one admin when two are made at once", async () => {
    // Neither looks again before both are made.
    let made = 0;
    let bothMade = () => {};
    const both = new Promise<void>((resolve) => {
      bothMade = resolve;
    });
    const together = () =>
      real({
        add: async (...args) => {
          const user = await h.provider.users.add(...args);
          made += 1;
          if (made === 2) bothMade();
          await both;
          return user;
        },
      });
    const runs = [together(), together()];
    const emails = ["you@example.com", "boss@example.com"];
    const codes = await Promise.all(
      runs.map((t, at) => t.run("user:first-admin", [emails[at] as string])),
    );
    expect(codes).toEqual([0, 0]);
    const [left, ...others] = await people();
    expect(others).toEqual([]);
    const kept = emails.findIndex((email) => left === `${email} admin`);
    expect(runs[kept]?.out).toEqual([`${emails[kept]} is the first admin. They can sign in now.`]);
    expect(runs[1 - kept]?.out).toEqual([HAS_ADMIN]);
  });

  it("--check says yes or no and nothing else", async () => {
    const check = async () => {
      const t = real();
      expect(await t.run("user:first-admin", ["--check"])).toBe(0);
      expect(t.err).toEqual([]);
      return t.out;
    };
    await h.provider.users.add("member@example.com");
    expect(await check()).toEqual(["no"]);
    await h.provider.users.add("boss@example.com", "admin");
    expect(await check()).toEqual(["yes"]);
    expect(await people()).toEqual(["member@example.com user", "boss@example.com admin"]);
  });

  it.each([
    [[]],
    [["you@example.com", "boss@example.com"]],
    [["--check", "you@example.com"]],
    // A mistyped flag, and an address that reads as one.
    [["--chekc"]],
    [[" -you@example.com"]],
  ])("refuses no email, two, or a flag it does not have: %j", async (args) => {
    const t = real();
    expect(await t.run("user:first-admin", args)).toBe(2);
    expect(t.err).toEqual(["usage: stack user:first-admin <email> | --check"]);
    expect(t.out).toEqual([]);
    expect(t.databaseUrls).toEqual([]);
    expect(await people()).toEqual([]);
  });

  it("refuses what is no address, adding no one", async () => {
    const t = real();
    await expect(t.run("user:first-admin", ["you"])).rejects.toThrow(
      '"you" is not a valid email address',
    );
    expect(await people()).toEqual([]);
  });

  it("fails clearly when the auth loader returns no auth object", async () => {
    for (const args of [["you@example.com"], ["--check"]]) {
      await expect(app(undefined).run("user:first-admin", args)).rejects.toThrow(
        "stack.config.ts: the `auth` setting must load a StackAuth.",
      );
    }
  });
});
