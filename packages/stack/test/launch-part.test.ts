import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { builtinPackage } from "../src/cli/builtin.ts";
import { coreLaunch } from "../src/cli/launch.ts";
import type { LaunchRun, StackPackage } from "../src/stack/contracts.ts";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "stack-launch-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** A run in `dir` with `packages` composed. The core's part asks nothing and reaches no service, so those pieces throw. */
function run(packages: StackPackage[] = []): LaunchRun {
  const refuse = () => {
    throw new Error("the core's part called a piece of the run it does not need");
  };
  return {
    cwd: dir,
    env: {},
    exec: async () => refuse(),
    ask: async () => undefined,
    log: refuse,
    error: refuse,
    importApp: async () => refuse(),
    packages: [builtinPackage(), ...packages],
    app: { name: "my-app", title: "My App", basePath: "" },
    live: false,
    address: async () => refuse(),
    has: refuse,
    read: async () => refuse(),
    given: refuse,
    unused: refuse,
    option: refuse,
    answer: async () => refuse(),
    note: refuse,
  };
}

const made = (name: string) => ({
  name,
  environments: ["production", "preview"],
  readable: true,
  value: "made",
});

describe("the core's part in `stack launch`", () => {
  it("makes CRON_SECRET only for an app with a schedule", async () => {
    const none = { variables: [] };
    expect(await coreLaunch(run())).toEqual(none);
    const vercelJson = (value: object) =>
      writeFileSync(join(dir, "vercel.json"), JSON.stringify(value));
    vercelJson({ framework: "nextjs" });
    expect(await coreLaunch(run())).toEqual(none);
    vercelJson({ crons: [] });
    expect(await coreLaunch(run())).toEqual(none);
    vercelJson({ crons: [{ path: "/api/cron/daily", schedule: "0 6 * * *" }] });
    expect(await coreLaunch(run())).toEqual({ variables: [made("CRON_SECRET")] });
  });

  it("makes HEALTH_TOKEN only when a package has a health check", async () => {
    const env = { from: "@scope/a/env", name: "aEnv" };
    expect(await coreLaunch(run([{ name: "@scope/a", runtime: { env } }]))).toEqual({
      variables: [],
    });
    const health = { from: "@scope/a/health", name: "aHealth" };
    expect(await coreLaunch(run([{ name: "@scope/a", runtime: { health } }]))).toEqual({
      variables: [made("HEALTH_TOKEN")],
    });
  });

  it("is the built-in package's `launch`", async () => {
    writeFileSync(join(dir, "vercel.json"), JSON.stringify({ crons: [{ path: "/a" }] }));
    expect(await builtinPackage().launch?.(run())).toEqual({ variables: [made("CRON_SECRET")] });
  });
});
