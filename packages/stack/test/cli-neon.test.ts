import { describe, expect, it } from "vitest";
import { runCli } from "../src/cli/index.ts";
import { fakeCli, hostOf, neonCalls } from "./helpers/fake-cli.ts";

describe("stack with-neon", () => {
  it("needs NEON_PROJECT_ID and names it", async () => {
    const t = fakeCli({ env: { NEON_PROJECT_ID: undefined } });
    expect(await runCli(["with-neon", "echo"], t.deps)).not.toBe(0);
    expect(t.err.join("\n")).toContain("NEON_PROJECT_ID");
    expect(t.calls).toEqual([]);
  });

  it("injects the dev branch's URLs and production's host, never production's URL", async () => {
    const t = fakeCli({ branches: ["production", "dev/wc"] });
    expect(await runCli(["with-neon", "pnpm", "dev"], t.deps)).toBe(0);
    const run = t.calls.at(-1);
    expect(run?.command).toBe("pnpm");
    expect(run?.args).toEqual(["dev"]);
    expect(run?.options?.inherit).toBe(true);
    expect(run?.options?.env).toMatchObject({
      DATABASE_URL: expect.stringContaining(hostOf("dev/wc", true)),
      DATABASE_URL_UNPOOLED: expect.stringContaining(hostOf("dev/wc", false)),
      PRODUCTION_DATABASE_HOST: hostOf("production", false),
    });
    expect(run?.options?.env?.DATABASE_URL).not.toContain("production");
  });

  it("refuses a branch that is the default", async () => {
    const t = fakeCli({ env: { NEON_DEV_BRANCH: "production" } });
    expect(await runCli(["with-neon", "echo"], t.deps)).not.toBe(0);
    expect(t.err.join("\n")).toContain("production");
    expect(t.calls.some((c) => c.command === "echo")).toBe(false);
  });

  it("points at dev-setup when the branch is missing", async () => {
    const t = fakeCli();
    expect(await runCli(["with-neon", "echo"], t.deps)).not.toBe(0);
    expect(t.err.join("\n")).toContain("stack dev-setup");
  });

  it("stands aside when DATABASE_URL or ENV_FILE is already set", async () => {
    for (const env of [
      { DATABASE_URL: "postgres://u:p@127.0.0.1/db" },
      { ENV_FILE: ".env.neon" },
    ]) {
      const t = fakeCli({ env });
      expect(await runCli(["with-neon", "pnpm", "dev"], t.deps)).toBe(0);
      expect(t.calls).toHaveLength(1);
      expect(t.calls[0]?.options?.env).toMatchObject(env);
    }
  });

  it("needs a command", async () => {
    const t = fakeCli();
    expect(await runCli(["with-neon"], t.deps)).toBe(2);
  });
});

describe("stack dev-setup", () => {
  it("creates dev/<user> from seed, not production, then migrates it", async () => {
    const t = fakeCli({ branches: ["production", "seed"] });
    expect(await runCli(["dev-setup"], t.deps)).toBe(0);
    const create = neonCalls(t.calls).find((a) => a[1] === "create");
    expect(create).toEqual(expect.arrayContaining(["--name", "dev/wc", "--parent", "seed"]));
    expect(create).not.toContain("production");
    const migrate = t.calls.at(-1);
    expect([migrate?.command, ...(migrate?.args ?? [])]).toEqual([
      "pnpm",
      "exec",
      "drizzle-kit",
      "migrate",
    ]);
    expect(migrate?.options?.env?.DATABASE_URL_UNPOOLED).toContain(hostOf("dev/wc", false));
  });

  it("leaves an existing dev branch alone", async () => {
    const t = fakeCli({ branches: ["production", "seed", "dev/wc"] });
    expect(await runCli(["dev-setup"], t.deps)).toBe(0);
    expect(neonCalls(t.calls).some((a) => a[1] === "create")).toBe(false);
  });

  it("asks for `stack neon seed` when there is no seed branch", async () => {
    const t = fakeCli();
    expect(await runCli(["dev-setup"], t.deps)).not.toBe(0);
    expect(t.err.join("\n")).toContain("stack neon seed");
  });

  it("refuses to use production as the dev branch", async () => {
    const t = fakeCli({ branches: ["production", "seed"], env: { NEON_DEV_BRANCH: "production" } });
    expect(await runCli(["dev-setup"], t.deps)).not.toBe(0);
  });
});

describe("stack neon seed", () => {
  const seedDeps = (t: ReturnType<typeof fakeCli>, seeded: unknown[] = []) => {
    t.deps.importModule = async (specifier) =>
      specifier.endsWith("db/seed.ts")
        ? { default: async (db: unknown) => void seeded.push(db) }
        : { db: "the-db" };
  };

  it("cuts seed schema-only from production, migrates, then runs db/seed.ts", async () => {
    const t = fakeCli({ branches: ["production"] });
    const seeded: unknown[] = [];
    seedDeps(t, seeded);
    expect(await runCli(["neon", "seed"], t.deps)).toBe(0);
    const create = neonCalls(t.calls).find((a) => a[1] === "create");
    expect(create).toEqual(
      expect.arrayContaining(["--name", "seed", "--parent", "production", "--schema-only"]),
    );
    expect(t.statements).toEqual([]);
    expect(t.calls.at(-1)?.args).toEqual(["exec", "drizzle-kit", "migrate"]);
    expect(t.deps.env.DATABASE_URL).toContain(hostOf("seed", true));
    expect(seeded).toEqual(["the-db"]);
  });

  it("recreates an existing seed branch", async () => {
    const t = fakeCli({ branches: ["production", "seed"] });
    seedDeps(t);
    expect(await runCli(["neon", "seed"], t.deps)).toBe(0);
    const verbs = neonCalls(t.calls)
      .map((a) => a[1])
      .filter((v) => v === "delete" || v === "create");
    expect(verbs).toEqual(["delete", "create"]);
  });

  it("falls back to a full copy and truncates every public table when --schema-only fails", async () => {
    const t = fakeCli({ branches: ["production"], failSchemaOnly: true });
    seedDeps(t);
    expect(await runCli(["neon", "seed"], t.deps)).toBe(0);
    const creates = neonCalls(t.calls).filter((a) => a[1] === "create");
    expect(creates).toHaveLength(2);
    expect(creates[1]).not.toContain("--schema-only");
    expect(t.statements[0]).toContain("pg_tables");
    expect(t.statements[1]).toBe(
      'TRUNCATE TABLE "public"."app_user", "public"."x" RESTART IDENTITY CASCADE',
    );
  });

  it("fails when no branch can be created", async () => {
    const t = fakeCli({ branches: ["production"], failCreate: true });
    seedDeps(t);
    expect(await runCli(["neon", "seed"], t.deps)).not.toBe(0);
    expect(t.statements).toEqual([]);
  });
});

describe("stack neon reset-preview", () => {
  it("re-cuts preview from seed and prints its pooled URL", async () => {
    const t = fakeCli({ branches: ["production", "seed", "preview"] });
    expect(await runCli(["neon", "reset-preview"], t.deps)).toBe(0);
    const verbs = neonCalls(t.calls).map((a) => a[1]);
    expect(verbs.indexOf("delete")).toBeLessThan(verbs.indexOf("create"));
    const create = neonCalls(t.calls).find((a) => a[1] === "create");
    expect(create).toEqual(expect.arrayContaining(["--name", "preview", "--parent", "seed"]));
    expect(t.out.join("\n")).toContain(hostOf("preview", true));
  });
});

describe("runCli", () => {
  it("rejects an unknown command with usage", async () => {
    const t = fakeCli();
    expect(await runCli(["nope"], t.deps)).toBe(2);
    expect(t.err.join("\n")).toContain("usage");
  });
});
