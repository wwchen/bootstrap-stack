import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { runCli } from "../src/cli/index.ts";
import { syncBlocks } from "../src/cli/sync-blocks.ts";

const MD = ["<!-- BEGIN:stack -->", "<!-- END:stack -->"] as const;
const HASH = ["# BEGIN:stack", "# END:stack"] as const;
const TARGETS = ["AGENTS.md", "CLAUDE.md", ".gitignore", ".env.example"] as const;

let dir: string;
const write = (name: string, text: string) => writeFileSync(join(dir, name), text);
const read = (name: string) => readFileSync(join(dir, name), "utf8");
const snapshot = () => Object.fromEntries(TARGETS.map((t) => [t, tryRead(t)]));
function tryRead(name: string): string | null {
  try {
    return read(name);
  } catch {
    return null;
  }
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "sync-blocks-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("syncBlocks", () => {
  test("text outside markers is preserved byte-for-byte", async () => {
    write("AGENTS.md", "# App\nmine\n<!-- BEGIN:stack -->\nold\n<!-- END:stack -->\nafter ✓\n");
    await syncBlocks(dir);
    const out = read("AGENTS.md");
    expect(out.startsWith("# App\nmine\n<!-- BEGIN:stack -->\n")).toBe(true);
    expect(out.endsWith("<!-- END:stack -->\nafter ✓\n")).toBe(true);
    expect(out).not.toContain("old\n");
  });

  test("CRLF files keep CRLF outside the block and get CRLF inside it", async () => {
    write(
      "CLAUDE.md",
      "# App\r\nmine\r\n<!-- BEGIN:stack -->\r\nold\r\n<!-- END:stack -->\r\nafter",
    );
    await syncBlocks(dir);
    const out = read("CLAUDE.md");
    expect(out.startsWith("# App\r\nmine\r\n<!-- BEGIN:stack -->\r\n")).toBe(true);
    expect(out.endsWith("<!-- END:stack -->\r\nafter")).toBe(true);
    expect(out.replace(/\r\n/g, "")).not.toContain("\n");
  });

  test("a missing final newline is kept when markers exist", async () => {
    write("AGENTS.md", "<!-- BEGIN:stack -->\nold\n<!-- END:stack -->");
    await syncBlocks(dir);
    expect(read("AGENTS.md").endsWith("<!-- END:stack -->")).toBe(true);
  });

  test("missing markers → block appended once; second run changes nothing", async () => {
    write("AGENTS.md", "# Mine\nno newline at end");
    write(".env.example", "# my own\nFOO=\n");
    const first = await syncBlocks(dir);
    expect(first.changed.sort()).toEqual([...TARGETS].sort());
    const after = snapshot();
    expect(after["AGENTS.md"]?.startsWith("# Mine\nno newline at end\n")).toBe(true);
    expect(after["AGENTS.md"]?.match(/BEGIN:stack/g)).toHaveLength(1);
    expect(after[".env.example"]?.startsWith("# my own\nFOO=\n")).toBe(true);

    const second = await syncBlocks(dir);
    expect(second.changed).toEqual([]);
    expect(snapshot()).toEqual(after);
  });

  test("missing files are created with just the block", async () => {
    await syncBlocks(dir);
    for (const t of TARGETS) expect(tryRead(t)).toMatch(/BEGIN:stack/);
    expect(read("AGENTS.md").startsWith(MD[0])).toBe(true);
    expect(read(".gitignore").startsWith(HASH[0])).toBe(true);
  });

  test(".gitignore keeps !.env.example as its last line", async () => {
    write(".gitignore", "node_modules\n.env*\n");
    await syncBlocks(dir);
    const lines = read(".gitignore").trimEnd().split("\n");
    expect(lines.at(-2)).toBe("!.env.example");
    expect(lines.at(-1)).toBe(HASH[1]);
    expect(lines.indexOf("!.env.example")).toBeGreaterThan(lines.indexOf(".env*", 2));
  });

  test("text after the END marker in .gitignore is untouched", async () => {
    write(".gitignore", "mine\n# BEGIN:stack\nold\n# END:stack\n!keep-me\nlast");
    await syncBlocks(dir);
    expect(read(".gitignore").endsWith("# END:stack\n!keep-me\nlast")).toBe(true);
    expect(read(".gitignore").startsWith("mine\n# BEGIN:stack\n")).toBe(true);
  });

  test.each([
    ["indented", "  <!-- BEGIN:stack -->\nquoted\n"],
    ["trailing whitespace on both", "<!-- BEGIN:stack --> \nold\n<!-- END:stack -->\t\n"],
  ])("near-miss markers (%s) refuse instead of appending a second block", async (_n, text) => {
    write("AGENTS.md", text);
    await expect(syncBlocks(dir)).rejects.toThrow(/AGENTS\.md/);
    expect(read("AGENTS.md")).toBe(text);
    expect(tryRead("CLAUDE.md")).toBeNull();
  });

  test("the env example lists names with empty values and no secrets", async () => {
    await syncBlocks(dir);
    const assignments = read(".env.example")
      .split("\n")
      .filter((l) => /^[A-Z_]+=/.test(l));
    expect(assignments).toContain("DATABASE_URL=");
    expect(assignments.length).toBeGreaterThan(5);
    for (const l of assignments) expect(l).toMatch(/=$/);
  });

  test("--check reports stale files without writing", async () => {
    write("AGENTS.md", "mine\n");
    const before = snapshot();
    const result = await syncBlocks(dir, { check: true });
    expect(result.changed.length).toBe(TARGETS.length);
    expect(snapshot()).toEqual(before);
    await syncBlocks(dir);
    expect((await syncBlocks(dir, { check: true })).changed).toEqual([]);
  });

  test.each([
    ["a BEGIN without END", `x\n${MD[0]}\nold\n`],
    ["an END without BEGIN", `x\n${MD[1]}\n`],
    ["END before BEGIN", `${MD[1]}\nmid\n${MD[0]}\n`],
    ["two BEGIN blocks", `${MD[0]}\na\n${MD[1]}\n${MD[0]}\nb\n${MD[1]}\n`],
  ])("malformed markers (%s) refuse, name the file and change nothing", async (_n, text) => {
    write("CLAUDE.md", text);
    write("AGENTS.md", "mine\n");
    const before = snapshot();
    await expect(syncBlocks(dir)).rejects.toThrow(/CLAUDE\.md/);
    expect(snapshot()).toEqual(before);
  });

  test("works from a directory with unrelated files and a nested cwd path", async () => {
    mkdirSync(join(dir, "sub"));
    await syncBlocks(join(dir, "sub"));
    expect(readFileSync(join(dir, "sub", "AGENTS.md"), "utf8")).toMatch(/BEGIN:stack/);
  });
});

describe("stack sync-blocks", () => {
  const run = async (args: string[]) => {
    const out: string[] = [];
    const err: string[] = [];
    const code = await runCli(["sync-blocks", ...args], {
      env: {},
      cwd: dir,
      exec: async () => ({ stdout: "", code: 0 }),
      log: (m) => out.push(m),
      error: (m) => err.push(m),
    });
    return { code, out, err };
  };

  test("writes, then --check passes", async () => {
    expect((await run([])).code).toBe(0);
    expect((await run(["--check"])).code).toBe(0);
  });

  test("--check exits 1 and names the stale files", async () => {
    const r = await run(["--check"]);
    expect(r.code).toBe(1);
    expect(r.err.join("\n")).toContain("AGENTS.md");
    expect(tryRead("AGENTS.md")).toBeNull();
  });

  test("malformed markers exit 1 with the file name", async () => {
    write("AGENTS.md", `${MD[0]}\n`);
    const r = await run([]);
    expect(r.code).toBe(1);
    expect(r.err.join("\n")).toContain("AGENTS.md");
  });
});
