import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { builtinPackage } from "../src/cli/builtin.ts";
import { checkCommand } from "../src/cli/check.ts";
import { syncCommand } from "../src/cli/sync.ts";
import type { Check, CommandContext, StackPackage } from "../src/stack/contracts.ts";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "check-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const passing = (name: string, ran: string[]): Check => ({
  name,
  run: async () => {
    ran.push(name);
  },
});
const failing = (name: string, ran: string[], thrown: unknown): Check => ({
  name,
  run: async () => {
    ran.push(name);
    throw thrown;
  },
});
const pkg = (name: string, checks: Check[]): StackPackage => ({ name, checks });

const context = (packages: StackPackage[]) => {
  const out: string[] = [];
  const err: string[] = [];
  const ctx: CommandContext = {
    cwd: dir,
    env: {},
    exec: async () => ({ stdout: "", code: 0 }),
    log: (m) => out.push(m),
    error: (m) => err.push(m),
    importApp: async () => ({}),
    packages: [builtinPackage(), ...packages],
  };
  return { ctx, out, err };
};

/** An app whose stack files are written, so `sync --check` finds nothing stale. */
async function synced(packages: StackPackage[]) {
  const run = context(packages);
  await syncCommand(run.ctx, []);
  return context(packages);
}

describe("checkCommand", () => {
  test("passes when sync is current and every check passes, saying so once", async () => {
    const ran: string[] = [];
    const { ctx, out, err } = await synced([pkg("@test/a", [passing("one", ran)])]);
    expect(await checkCommand(ctx, [])).toBe(0);
    expect(ran).toEqual(["one"]);
    expect(out).toEqual(["stack check: all passed"]);
    expect(err).toEqual([]);
  });

  test("a stale sync fails it, and the checks still run", async () => {
    const ran: string[] = [];
    const { ctx, out, err } = context([pkg("@test/a", [passing("one", ran)])]);
    expect(await checkCommand(ctx, [])).toBe(1);
    expect(ran).toEqual(["one"]);
    expect(out).toEqual([]);
    expect(err).toContain("@wwchen/stack: sync --check: files are stale: run `stack sync`");
    expect(err.at(-1)).toBe("stack check: 1 failed");
  });

  test("a refusal from sync is a failure named by its message", async () => {
    const { ctx, err } = await synced([]);
    const { writeFileSync } = await import("node:fs");
    writeFileSync(join(dir, "AGENTS.md"), "<!-- BEGIN:stack -->\n");
    expect(await checkCommand(ctx, [])).toBe(1);
    expect(err.some((l) => l.startsWith("@wwchen/stack: sync --check: AGENTS.md:"))).toBe(true);
    expect(err.at(-1)).toBe("stack check: 1 failed");
  });

  test("two failing checks are both named by package and check, with their messages", async () => {
    const ran: string[] = [];
    const { ctx, err } = await synced([
      pkg("@test/a", [failing("alpha", ran, new Error("alpha broke"))]),
      pkg("@test/b", [failing("beta", ran, new Error("beta broke"))]),
    ]);
    expect(await checkCommand(ctx, [])).toBe(1);
    expect(err).toEqual([
      "@test/a: alpha: alpha broke",
      "@test/b: beta: beta broke",
      "stack check: 2 failed",
    ]);
  });

  test("a check after a failing one still runs, in package order", async () => {
    const ran: string[] = [];
    const { ctx, err } = await synced([
      pkg("@test/a", [failing("first", ran, new Error("no")), passing("second", ran)]),
      pkg("@test/b", [passing("third", ran)]),
    ]);
    expect(await checkCommand(ctx, [])).toBe(1);
    expect(ran).toEqual(["first", "second", "third"]);
    expect(err.at(-1)).toBe("stack check: 1 failed");
  });

  test("a check that throws a non-Error is named with its string form", async () => {
    const ran: string[] = [];
    const { ctx, err } = await synced([pkg("@test/a", [failing("odd", ran, "plain text")])]);
    expect(await checkCommand(ctx, [])).toBe(1);
    expect(err[0]).toBe("@test/a: odd: plain text");
  });

  test("an argument is refused", async () => {
    const { ctx } = context([]);
    await expect(checkCommand(ctx, ["--fix"])).rejects.toThrow("check: unknown argument --fix");
  });
});
