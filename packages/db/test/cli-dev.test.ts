import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fakeCli, hostOf, run } from "./helpers/fake-cli.ts";

const LOCAL_URL = "postgres://postgres@127.0.0.1:54999/postgres";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "stack-dev-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/**
 * A fake CLI with a fake PGlite server: `events` records, in order, the server starting and stopping, each command run, and the app's seed (with the DATABASE_URL it saw).
 */
function local(opts: Parameters<typeof fakeCli>[0] = {}) {
  const t = fakeCli(opts);
  t.deps.cwd = dir;
  const events: string[] = [];
  const dataDirs: string[] = [];
  t.deps.startLocalDatabase = async (dataDir) => {
    dataDirs.push(dataDir);
    events.push("start");
    return { url: LOCAL_URL, stop: async () => void events.push("stop") };
  };
  const exec = t.deps.exec;
  t.deps.exec = async (command, args, options) => {
    events.push(`${command} ${args.join(" ")}`);
    return exec(command, args, options);
  };
  const ended: unknown[] = [];
  t.deps.importModule = async (specifier) =>
    specifier.endsWith("db/seed.ts")
      ? { default: async () => void events.push(`seed ${t.deps.env.DATABASE_URL}`) }
      : { db: { $client: { end: async () => void ended.push(true) } } };
  return { ...t, events, dataDirs, ended };
}

const nextDev = (t: ReturnType<typeof local>) =>
  t.calls.find((c) => c.args.join(" ").startsWith("exec next dev"));

describe("stack dev --pglite", () => {
  it("serves PGlite from .local-db, migrates, seeds, runs next dev on it, then stops it", async () => {
    const t = local();
    expect(await run(["dev", "--pglite"], t.deps)).toBe(0);
    expect(t.dataDirs).toEqual([join(dir, ".local-db")]);
    expect(t.events).toEqual([
      "start",
      "pnpm exec drizzle-kit migrate",
      `seed ${LOCAL_URL}`,
      "pnpm exec next dev",
      "stop",
    ]);
    // The seed's pool held PGlite's one connection: it is closed before next dev starts.
    expect(t.ended).toEqual([true]);
    expect(t.calls.filter((c) => c.command === "neon")).toEqual([]);
  });

  it("hands migrate and next dev the loopback DATABASE_URL, and an empty UNPOOLED", async () => {
    // A `.env` pointing at Neon must not win: the server's URL does, and UNPOOLED stays empty.
    writeFileSync(
      join(dir, ".env"),
      `DATABASE_URL=postgres://u:p@${hostOf("dev/wc", true)}/db\nDATABASE_URL_UNPOOLED=postgres://u:p@${hostOf("dev/wc", false)}/db\nAPP_NAME=from-dotenv\n`,
    );
    const t = local();
    expect(await run(["dev", "--pglite", "--port", "4000"], t.deps)).toBe(0);
    const migrate = t.calls.find((c) => c.args.includes("migrate"));
    for (const call of [migrate, nextDev(t)]) {
      expect(call?.options?.env).toMatchObject({
        DATABASE_URL: LOCAL_URL,
        DATABASE_URL_UNPOOLED: "",
        APP_NAME: "from-dotenv",
      });
      expect(call?.options?.inherit).toBe(true);
    }
    expect(nextDev(t)?.args).toEqual(["exec", "next", "dev", "--port", "4000"]);
  });

  it("seeds only a new database; a later run keeps its data", async () => {
    mkdirSync(join(dir, ".local-db"));
    writeFileSync(join(dir, ".local-db", "PG_VERSION"), "17\n");
    const t = local();
    expect(await run(["dev", "--pglite"], t.deps)).toBe(0);
    expect(t.events.some((e) => e.startsWith("seed"))).toBe(false);
    expect(t.events).toContain("pnpm exec drizzle-kit migrate");
    expect(readFileSync(join(dir, ".local-db", "PG_VERSION"), "utf8")).toBe("17\n");
  });

  it("passes next dev's exit code through, and still stops the server", async () => {
    const t = local();
    const exec = t.deps.exec;
    t.deps.exec = async (c, a, o) =>
      a.includes("next") ? { stdout: "", code: 130 } : exec(c, a, o);
    expect(await run(["dev", "--pglite"], t.deps)).toBe(130);
    expect(t.events.at(-1)).toBe("stop");
  });

  it("does not start next dev when the migration fails; stops the server and drops the new data", async () => {
    const t = local();
    const exec = t.deps.exec;
    t.deps.exec = async (c, a, o) =>
      a.includes("migrate") ? { stdout: "", code: 4 } : exec(c, a, o);
    expect(await run(["dev", "--pglite"], t.deps)).toBe(4);
    expect(nextDev(t)).toBeUndefined();
    expect(t.events).toEqual(["start", "stop"]);
    expect(existsSync(join(dir, ".local-db"))).toBe(false);
  });

  it("on Ctrl-C during the first run's seed, starts nothing, stops the server and drops the new data", async () => {
    const t = local();
    const before = process.listenerCount("SIGINT");
    t.deps.importModule = async (specifier) =>
      specifier.endsWith("db/seed.ts")
        ? {
            default: async () => {
              // The terminal's Ctrl-C: without a listener, Node would exit here and skip the cleanup.
              expect(process.listenerCount("SIGINT")).toBeGreaterThan(before);
              process.emit("SIGINT");
            },
          }
        : { db: {} };
    expect(await run(["dev", "--pglite"], t.deps)).toBe(130);
    expect(nextDev(t)).toBeUndefined();
    expect(t.events).toEqual(["start", "pnpm exec drizzle-kit migrate", "stop"]);
    expect(existsSync(join(dir, ".local-db"))).toBe(false);
    expect(process.listenerCount("SIGINT")).toBe(before);
  });

  it("stops the server and drops the new data when the seed throws", async () => {
    const t = local();
    t.deps.importModule = async (specifier) =>
      specifier.endsWith("db/seed.ts")
        ? {
            default: async () => {
              throw new Error("bad row");
            },
          }
        : { db: {} };
    expect(await run(["dev", "--pglite"], t.deps)).toBe(1);
    expect(t.err.join("\n")).toContain("bad row");
    expect(t.events.at(-1)).toBe("stop");
    expect(nextDev(t)).toBeUndefined();
    expect(existsSync(join(dir, ".local-db"))).toBe(false);
  });

  it("keeps an existing database when a later run fails", async () => {
    mkdirSync(join(dir, ".local-db"));
    const t = local();
    const exec = t.deps.exec;
    t.deps.exec = async (c, a, o) =>
      a.includes("migrate") ? { stdout: "", code: 4 } : exec(c, a, o);
    expect(await run(["dev", "--pglite"], t.deps)).toBe(4);
    expect(existsSync(join(dir, ".local-db"))).toBe(true);
  });

  it("reports a server that cannot start, leaving no data dir behind", async () => {
    const t = local();
    t.deps.startLocalDatabase = async () => {
      throw new Error("PGlite could not be loaded from the app");
    };
    expect(await run(["dev", "--pglite"], t.deps)).toBe(1);
    expect(t.err.join("\n")).toContain("PGlite could not be loaded");
    expect(t.calls).toEqual([]);
    expect(existsSync(join(dir, ".local-db"))).toBe(false);
  });
});

describe("stack dev", () => {
  it("without --local, runs next dev on your Neon dev branch", async () => {
    const t = local({ branches: ["production", "dev/wc"] });
    expect(await run(["dev"], t.deps)).toBe(0);
    expect(t.events).not.toContain("start");
    expect(nextDev(t)?.options?.env?.DATABASE_URL).toContain(hostOf("dev/wc", true));
  });
});

// `stack dev --pglite` keeps its database in `.local-db/`, which the core's `.gitignore` block ignores.
describe("the core's .gitignore block", () => {
  it("ignores .local-db", () => {
    const block = readFileSync(new URL("../../stack/blocks/gitignore", import.meta.url), "utf8");
    expect(block.split("\n")).toContain(".local-db/");
  });
});
