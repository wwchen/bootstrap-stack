import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { builtinPackage } from "../src/cli/builtin.ts";
import { checkCommand } from "../src/cli/check.ts";
import { syncCommand } from "../src/cli/sync.ts";
import {
  type Check,
  type CommandContext,
  GENERATED,
  type StackPackage,
} from "../src/stack/contracts.ts";
import { POLICY_ADVICE } from "../src/stack/core-settings.ts";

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

const context = (packages: StackPackage[], core = builtinPackage()) => {
  const out: string[] = [];
  const err: string[] = [];
  const ctx: CommandContext = {
    cwd: dir,
    env: {},
    exec: async () => ({ stdout: "", code: 0 }),
    log: (m) => out.push(m),
    error: (m) => err.push(m),
    ask: async () => undefined,
    importApp: async () => ({}),
    packages: [core, ...packages],
  };
  return { ctx, out, err };
};

/** The app's own files the core's owned files import. */
const CORE_STARTERS = ["src/lib/env.ts", "next.config.app.ts"];

/** Writes each of `paths` in the app, with any folder it needs. */
function writeApp(paths: readonly string[]) {
  for (const path of paths) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), "export {};\n");
  }
}

/** An app whose stack files are written, so `sync --check` finds nothing stale, and which has the core's starter files. */
async function synced(packages: StackPackage[]) {
  const run = context(packages);
  await syncCommand(run.ctx, []);
  writeApp(CORE_STARTERS);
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
    writeApp(CORE_STARTERS);
    expect(await checkCommand(ctx, [])).toBe(1);
    expect(ran).toEqual(["one"]);
    expect(out).toEqual([]);
    expect(err).toContain("@wwchen/stack: sync --check: files are stale: run `stack sync`");
    expect(err.at(-1)).toBe("stack check: 1 failed");
  });

  test("fails once stack.config.ts changes, naming the settings module and leaving it as it was", async () => {
    await synced([]);
    const module = join(dir, GENERATED.settings);
    const before = readFileSync(module, "utf8");
    const changed = builtinPackage({ allowedOrigins: { images: ["https://a.example"] } });
    const { ctx, out, err } = context([], changed);
    expect(await checkCommand(ctx, [])).toBe(1);
    expect(out).toEqual([]);
    expect(err).toEqual([
      "stale stack files: src/stack/settings.ts. Run `stack sync`.",
      "@wwchen/stack: sync --check: files are stale: run `stack sync`",
      "stack check: 1 failed",
    ]);
    expect(readFileSync(module, "utf8")).toBe(before);
  });

  test("a refusal from sync is a failure named by its message", async () => {
    const { ctx, err } = await synced([]);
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

  test("a policy of the app's own fails it, by the file that sets it", async () => {
    const { ctx, err } = await synced([]);
    writeFileSync(join(dir, "src/middleware.ts"), 'h.set("Content-Security-Policy", v);\n');
    expect(await checkCommand(ctx, [])).toBe(1);
    expect(err).toEqual([
      `@wwchen/stack: policy: src/middleware.ts: ${POLICY_ADVICE}`,
      "stack check: 1 failed",
    ]);
  });

  test("names each of the core's starter files the app lacks, on a line of its own, with where the README shows it", async () => {
    const { ctx, err } = await synced([]);
    for (const path of CORE_STARTERS) rmSync(join(dir, path));
    expect(await checkCommand(ctx, [])).toBe(1);
    expect(err).toEqual([
      '@wwchen/stack: src/lib/env.ts: missing: write it as @wwchen/stack\'s README shows it, under "Files the app writes".',
      '@wwchen/stack: next.config.app.ts: missing: write it as @wwchen/stack\'s README shows it, under "Files the app writes".',
      "stack check: 2 failed",
    ]);
  });

  test("names only the starter file that is missing", async () => {
    const { ctx, err } = await synced([]);
    rmSync(join(dir, "next.config.app.ts"));
    expect(await checkCommand(ctx, [])).toBe(1);
    expect(err).toEqual([
      '@wwchen/stack: next.config.app.ts: missing: write it as @wwchen/stack\'s README shows it, under "Files the app writes".',
      "stack check: 1 failed",
    ]);
  });

  test("an argument is refused", async () => {
    const { ctx } = context([]);
    await expect(checkCommand(ctx, ["--fix"])).rejects.toThrow("check: unknown argument --fix");
  });
});
