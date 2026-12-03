import { userInfo } from "node:os";
import { describe, expect, it } from "vitest";
import { databaseEnv } from "../src/db/branches.ts";
import { fakeCli, hostOf, neonCalls } from "./helpers/fake-cli.ts";

/** A command's context over the fake Neon CLI. */
function context(opts: Parameters<typeof fakeCli>[0]) {
  const t = fakeCli(opts);
  const { cwd, env, exec } = t.deps;
  const log = (m: string) => t.out.push(m);
  const error = (m: string) => t.err.push(m);
  return { ...t, ctx: { cwd, env, exec, log, error } };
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
