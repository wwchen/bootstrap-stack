import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type FakeDeps, fakeCli, hostOf, run } from "./helpers/fake-cli.ts";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "stack-run-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** Runs a program for real, handing it the terminal. */
const realExec: FakeDeps["exec"] = (command, args, options = {}) =>
  new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      env: options.env as NodeJS.ProcessEnv | undefined,
      stdio: "inherit",
    });
    child.on("error", reject);
    child.on("close", (code) => resolve({ stdout: "", code: code ?? 1 }));
  });

const runs = (t: ReturnType<typeof fakeCli>) => t.calls.filter((c) => c.command === "/bin/node");

function app(opts: Parameters<typeof fakeCli>[0] = {}) {
  const t = fakeCli(opts);
  t.deps.cwd = dir;
  t.deps.execPath = "/bin/node";
  return t;
}

describe("stack run", () => {
  it("runs the script with this Node, passing its arguments through", async () => {
    const t = app({ branches: ["production", "dev/wc"] });
    expect(await run(["run", "scripts/backfill.ts", "--days", "3"], t.deps)).toBe(0);
    expect(runs(t).map((c) => c.args)).toEqual([[join(dir, "scripts/backfill.ts"), "--days", "3"]]);
    expect(runs(t)[0]?.options?.inherit).toBe(true);
  });

  it("gives the script your dev branch, as with-neon does", async () => {
    const t = app({ branches: ["production", "dev/wc"] });
    expect(await run(["run", "scripts/x.ts"], t.deps)).toBe(0);
    expect(runs(t)[0]?.options?.env).toMatchObject({
      DATABASE_URL: expect.stringContaining(hostOf("dev/wc", true)),
      PRODUCTION_DATABASE_HOST: hostOf("production", false),
    });
  });

  it("fills in what is still unset from the app's .env; the branch wins over it", async () => {
    writeFileSync(join(dir, ".env"), "FROM_DOTENV=yes\nDATABASE_URL=postgres://u:p@elsewhere/db\n");
    const t = app({ branches: ["production", "dev/wc"] });
    expect(await run(["run", "scripts/x.ts"], t.deps)).toBe(0);
    const env = runs(t)[0]?.options?.env;
    expect(env?.FROM_DOTENV).toBe("yes");
    expect(env?.DATABASE_URL).toContain(hostOf("dev/wc", true));
  });

  it("refuses production's database without ENV_FILE, before the script starts", async () => {
    const prod = `postgres://u:p@${hostOf("production", false)}/db`;
    const t = app({
      env: { DATABASE_URL: prod, PRODUCTION_DATABASE_HOST: hostOf("production", false) },
    });
    expect(await run(["run", "scripts/x.ts"], t.deps)).toBe(1);
    expect(t.err.join("\n")).toContain("Refusing to use the production database");
    expect(runs(t)).toEqual([]);
  });

  it("refuses a remote database it cannot tell from production, before the script starts", async () => {
    const t = app({ env: { DATABASE_URL: "postgres://u:p@somewhere.example/db" } });
    expect(await run(["run", "scripts/x.ts"], t.deps)).toBe(1);
    expect(t.err.join("\n")).toContain("without PRODUCTION_DATABASE_HOST");
    expect(runs(t)).toEqual([]);
  });

  // ENV_FILE is the deliberate opt-in (production included): that file, and no Neon lookup.
  it("with ENV_FILE, loads that file instead and never asks Neon", async () => {
    const file = join(dir, ".env.production-admin");
    writeFileSync(file, "DATABASE_URL=postgres://u:p@prod.example/db\n");
    const t = app({ env: { ENV_FILE: file } });
    expect(await run(["run", "scripts/x.ts"], t.deps)).toBe(0);
    expect(t.calls.filter((c) => c.command === "neon")).toEqual([]);
    expect(runs(t)[0]?.options?.env).toMatchObject({
      ENV_FILE: file,
      DATABASE_URL: "postgres://u:p@prod.example/db",
    });
  });

  it("refuses a dev branch name that is production, running nothing", async () => {
    const t = app({ env: { NEON_DEV_BRANCH: "production" } });
    expect(await run(["run", "scripts/x.ts"], t.deps)).toBe(1);
    expect(t.err.join("\n")).toContain("production is production");
    expect(runs(t)).toEqual([]);
  });

  it("passes the script's exit code through", async () => {
    const t = app({ env: { DATABASE_URL: "postgres://u:p@127.0.0.1/db" } });
    const exec = t.deps.exec;
    t.deps.exec = async (c, a, o) => (c === "/bin/node" ? { stdout: "", code: 7 } : exec(c, a, o));
    expect(await run(["run", "scripts/x.ts"], t.deps)).toBe(7);
  });

  it("needs a script", async () => {
    const t = app();
    expect(await run(["run"], t.deps)).toBe(2);
    expect(t.err.join("\n")).toContain("usage: stack run");
  });

  it("really runs a TypeScript script with Node's type stripping", async () => {
    const script = join(dir, "hello.ts");
    writeFileSync(
      script,
      "const name: string = process.argv[2] ?? 'nobody';\nprocess.exitCode = name === 'ts' ? 3 : 0;\n",
    );
    const t = app({ env: { DATABASE_URL: "postgres://u:p@127.0.0.1/db" } });
    t.deps.execPath = process.execPath;
    t.deps.exec = realExec;
    expect(await run(["run", "hello.ts", "ts"], t.deps)).toBe(3);
  });
});
