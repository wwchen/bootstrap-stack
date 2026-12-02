import { describe, expect, it } from "vitest";
import type { Env } from "../src/cli/context.ts";
import { runCli } from "../src/cli/index.ts";
import { fakeCli, hostOf } from "./helpers/fake-cli.ts";

const LOCAL = { DATABASE_URL: "postgres://u:p@127.0.0.1:5432/app" };

function withAuth(
  add: (email: string, role?: string) => Promise<unknown>,
  opts: { env?: Env; branches?: string[]; defaultBranch?: string } = { env: LOCAL },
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

  it("fails clearly when the app has no auth export", async () => {
    const t = fakeCli({ env: LOCAL });
    t.deps.importModule = async () => ({});
    expect(await runCli(["user:create", "a@b.co"], t.deps)).toBe(1);
    expect(t.err.join("\n")).toContain("src/lib/auth.ts");
  });
});
