import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { databaseEnv, loadAppEnv, productionEnv } from "../src/branches.ts";
import { fakeCli, hostOf, neonCalls, urlOf } from "./helpers/fake-cli.ts";

/** A command's context over the fake Neon CLI. */
function context(opts: Parameters<typeof fakeCli>[0]) {
  const t = fakeCli(opts);
  const { cwd, env, exec } = t.deps;
  const log = (m: string) => t.out.push(m);
  const error = (m: string) => t.err.push(m);
  const ask = async () => undefined;
  const importApp = async () => ({});
  return { ...t, ctx: { cwd, env, exec, log, error, ask, importApp, packages: [] } };
}

describe("databaseEnv", () => {
  it("gives your dev branch's URLs and production's host, and says which branch", async () => {
    const t = context({ branches: ["production", "dev/pat"] });
    expect(await databaseEnv(t.ctx, { preview: false, username: "pat" })).toEqual({
      DATABASE_URL: expect.stringContaining(hostOf("dev/pat", true)),
      DATABASE_URL_UNPOOLED: expect.stringContaining(hostOf("dev/pat", false)),
      PRODUCTION_DATABASE_HOST: hostOf("production", false),
    });
    expect(t.err).toEqual(["[neon] dev/pat"]);
  });

  it("names the dev branch after the OS user by default", async () => {
    const mine = `dev/${userInfo().username}`;
    const t = context({ branches: ["production", mine] });
    const env = await databaseEnv(t.ctx, { preview: false });
    expect(env.DATABASE_URL).toContain(hostOf(mine, true));
  });

  it("gives nothing, asking no one, when DATABASE_URL already names a database", async () => {
    const t = context({ env: { DATABASE_URL: "postgres://127.0.0.1/app" } });
    expect(await databaseEnv(t.ctx, { preview: false })).toEqual({});
    expect(neonCalls(t.calls)).toEqual([]);
  });

  it("with preview, gives the shared preview branch's", async () => {
    const t = context({ branches: ["production", "seed", "preview"] });
    const env = await databaseEnv(t.ctx, { preview: true });
    expect(env.DATABASE_URL).toContain(hostOf("preview", true));
    expect(t.err).toEqual(["[neon] preview"]);
  });

  it("refuses a preview branch that is production's database", async () => {
    const t = context({ branches: ["production", "preview"], asProduction: ["preview"] });
    await expect(databaseEnv(t.ctx, { preview: true })).rejects.toThrow("production's database");
  });
});

describe("productionEnv", () => {
  it("gives production's connection, whatever its branch is called", async () => {
    const t = context({ branches: ["main", "seed", "dev/pat"], defaultBranch: "main" });
    expect(await productionEnv(t.ctx)).toEqual({
      DATABASE_URL: urlOf("main", true),
      DATABASE_URL_UNPOOLED: urlOf("main", false),
      PRODUCTION_DATABASE_HOST: hostOf("main", false),
    });
  });
});

// A package's command that runs the app's code loads its env the way the core's commands do: ENV_FILE, the deliberate production opt-in, names the file in place of `.env`.
describe("loadAppEnv", () => {
  const app = () => {
    const cwd = mkdtempSync(join(tmpdir(), "load-app-env-"));
    writeFileSync(join(cwd, ".env"), "FROM=dotenv\nKEPT=dotenv\n");
    writeFileSync(join(cwd, "production.env"), "FROM=production\n");
    return cwd;
  };

  it("fills in what is unset from the app's .env, never over a real variable", () => {
    const cwd = app();
    try {
      const env: Record<string, string | undefined> = { KEPT: "real" };
      loadAppEnv({ cwd, env });
      expect(env).toEqual({ FROM: "dotenv", KEPT: "real" });
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it("reads the file ENV_FILE names in place of .env, and refuses one that is missing", () => {
    const cwd = app();
    try {
      const env: Record<string, string | undefined> = { ENV_FILE: join(cwd, "production.env") };
      loadAppEnv({ cwd, env });
      expect(env.FROM).toBe("production");
      expect(env.KEPT).toBeUndefined();
      expect(() => loadAppEnv({ cwd, env: { ENV_FILE: join(cwd, "none.env") } })).toThrow(
        /no such file/,
      );
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });
});
