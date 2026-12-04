import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { builtinPackage } from "../src/cli/builtin.ts";
import { resolveDeps, STACK_PACKAGE } from "../src/cli/context.ts";
import { runCli } from "../src/cli/index.ts";
import { syncBlocks as sync } from "../src/cli/sync-blocks.ts";
import type { StackPackage } from "../src/stack/contracts.ts";
import { fakeCli } from "./helpers/fake-cli.ts";
import { layout, removeLayouts } from "./helpers/layout.ts";

const MD = ["<!-- BEGIN:stack -->", "<!-- END:stack -->"] as const;
const HASH = ["# BEGIN:stack", "# END:stack"] as const;
const TARGETS = ["AGENTS.md", "CLAUDE.md", ".gitignore", ".env.example"] as const;

/** The built-in package alone: an app with no `stack.config.ts`. */
const CORE = [builtinPackage(resolveDeps(fakeCli().deps))];
const syncBlocks = (cwd: string, opts?: { check?: boolean }) => sync(cwd, CORE, opts);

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
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  removeLayouts();
});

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

type Target = NonNullable<StackPackage["blocks"]>[number]["file"];
const SOURCE: Record<Target, string> = {
  "AGENTS.md": "AGENTS.md",
  "CLAUDE.md": "CLAUDE.md",
  ".gitignore": "gitignore",
  ".env.example": "env.example",
};

/** A package named `name` whose blocks hold `texts`, written as block files under `dir`. */
function blockPackage(name: string, texts: Partial<Record<Target, string>>): StackPackage {
  const root = join(dir, "packages", name);
  mkdirSync(root, { recursive: true });
  return {
    name,
    blocks: Object.entries(texts).map(([file, text]) => {
      const path = join(root, SOURCE[file as Target]);
      writeFileSync(path, text);
      return { file: file as Target, source: pathToFileURL(path) };
    }),
  };
}

/** Each marker line's name, in file order. */
const markers = (text: string) =>
  [...text.matchAll(/^(?:<!--|#) (BEGIN|END):(\S+)(?: -->)?$/gm)].map((m) => `${m[1]}:${m[2]}`);

describe("syncBlocks with composed packages", () => {
  const one = () =>
    blockPackage("@test/one", { "CLAUDE.md": "one rules\n", ".env.example": "ONE=\n" });
  const two = () =>
    blockPackage("@test/two", { "CLAUDE.md": "two rules\n", ".gitignore": "two.log\n" });

  test("writes each package's block under its own markers, in config order", async () => {
    await sync(dir, [...CORE, one(), two()]);
    expect(markers(read("CLAUDE.md"))).toEqual([
      "BEGIN:stack",
      "END:stack",
      "BEGIN:@test/one",
      "END:@test/one",
      "BEGIN:@test/two",
      "END:@test/two",
    ]);
    expect(read("CLAUDE.md")).toContain(
      "<!-- BEGIN:@test/one -->\none rules\n<!-- END:@test/one -->\n",
    );
    expect(markers(read(".env.example"))).toEqual([
      "BEGIN:stack",
      "END:stack",
      "BEGIN:@test/one",
      "END:@test/one",
    ]);
    expect(read(".env.example")).toContain("# BEGIN:@test/one\nONE=\n# END:@test/one\n");
    expect(markers(read(".gitignore"))).toEqual([
      "BEGIN:stack",
      "END:stack",
      "BEGIN:@test/two",
      "END:@test/two",
    ]);
    expect(markers(read("AGENTS.md"))).toEqual(["BEGIN:stack", "END:stack"]);
    expect((await sync(dir, [...CORE, one(), two()])).changed).toEqual([]);
  });

  test("appends a new block after the last block, ahead of the app's text below it", async () => {
    write("CLAUDE.md", "# App\n\n<!-- BEGIN:stack -->\n<!-- END:stack -->\n\nmine below\n");
    await sync(dir, [...CORE, one()]);
    const out = read("CLAUDE.md");
    expect(out.startsWith("# App\n\n<!-- BEGIN:stack -->\n")).toBe(true);
    expect(
      out.endsWith(
        "<!-- END:stack -->\n\n<!-- BEGIN:@test/one -->\none rules\n<!-- END:@test/one -->\n\nmine below\n",
      ),
    ).toBe(true);
  });

  test("removes a block for a package the app no longer composes", async () => {
    write("CLAUDE.md", "# App\n");
    const fresh = mkdtempSync(join(tmpdir(), "sync-blocks-fresh-"));
    try {
      writeFileSync(join(fresh, "CLAUDE.md"), "# App\n");
      await sync(fresh, [...CORE, two()]);

      await sync(dir, [...CORE, one(), two()]);
      const { changed } = await sync(dir, [...CORE, two()]);
      expect(changed.sort()).toEqual([".env.example", "CLAUDE.md"]);
      expect(read("CLAUDE.md")).not.toContain("BEGIN:@test/one");
      expect(read(".env.example")).not.toContain("@test/one");
      // Exactly what syncing without it from the start writes: no blank line is left behind.
      expect(read("CLAUDE.md")).toBe(readFileSync(join(fresh, "CLAUDE.md"), "utf8"));
      expect(read(".env.example")).toBe(readFileSync(join(fresh, ".env.example"), "utf8"));
    } finally {
      rmSync(fresh, { recursive: true, force: true });
    }
  });

  test("--check fails on a missing, stale or orphaned package block", async () => {
    await sync(dir, [...CORE, one()]);
    const before = snapshot();
    const missing = await sync(dir, [...CORE, one(), two()], { check: true });
    const orphaned = await sync(dir, CORE, { check: true });
    const stale = await sync(
      dir,
      [
        ...CORE,
        blockPackage("@test/one", {
          "CLAUDE.md": "one rules, revised\n",
          ".env.example": "ONE=\n",
        }),
      ],
      { check: true },
    );
    expect(missing.changed.sort()).toEqual([".gitignore", "CLAUDE.md"]);
    expect(orphaned.changed.sort()).toEqual([".env.example", "CLAUDE.md"]);
    expect(stale.changed).toEqual(["CLAUDE.md"]);
    expect(snapshot()).toEqual(before);
  });

  test("leaves an app's own text between blocks untouched", async () => {
    const mine = "\nmine, between the blocks ✓\n\n";
    write(
      "CLAUDE.md",
      `# App\n<!-- BEGIN:stack -->\nold\n<!-- END:stack -->\n${mine}<!-- BEGIN:@test/one -->\nold\n<!-- END:@test/one -->\nafter\n`,
    );
    await sync(dir, [...CORE, one()]);
    const out = read("CLAUDE.md");
    expect(out).toContain(`<!-- END:stack -->\n${mine}<!-- BEGIN:@test/one -->\none rules\n`);
    expect(out.endsWith("<!-- END:@test/one -->\nafter\n")).toBe(true);

    await sync(dir, CORE);
    expect(read("CLAUDE.md")).toContain(`<!-- END:stack -->\n${mine.trimEnd()}\nafter\n`);
  });

  test("never touches another tool's marked block, composed or not", async () => {
    const next = "<!-- BEGIN:nextjs-agent-rules -->\nNext's own\n<!-- END:nextjs-agent-rules -->\n";
    write("AGENTS.md", `<!-- BEGIN:stack -->\n<!-- END:stack -->\n\n${next}`);
    await sync(dir, [...CORE, blockPackage("@test/three", { "AGENTS.md": "three\n" })]);
    expect(read("AGENTS.md").endsWith(`<!-- END:@test/three -->\n\n${next}`)).toBe(true);
    await sync(dir, CORE);
    expect(read("AGENTS.md").endsWith(`<!-- END:stack -->\n\n${next}`)).toBe(true);
  });

  test("refuses a package that writes blocks under an unscoped name, and changes nothing", async () => {
    const before = snapshot();
    await expect(
      sync(dir, [...CORE, blockPackage("plain", { "CLAUDE.md": "x\n" })]),
    ).rejects.toThrow(/plain/);
    expect(snapshot()).toEqual(before);
  });

  test("refuses a package block source that does not exist, naming the package", async () => {
    const pkg: StackPackage = {
      name: "@test/gone",
      blocks: [{ file: "CLAUDE.md", source: pathToFileURL(join(dir, "nowhere.md")) }],
    };
    await expect(sync(dir, [...CORE, pkg])).rejects.toThrow(/@test\/gone/);
  });

  test.each([
    [
      "two BEGIN markers for one package",
      `${MD[0]}\n${MD[1]}\n<!-- BEGIN:@test/one -->\n<!-- END:@test/one -->\n<!-- BEGIN:@test/one -->\n<!-- END:@test/one -->\n`,
    ],
    ["an orphan without its END", `${MD[0]}\n${MD[1]}\n<!-- BEGIN:@test/old -->\nold\n`],
    [
      "overlapping blocks",
      `<!-- BEGIN:stack -->\n<!-- BEGIN:@test/one -->\n<!-- END:stack -->\n<!-- END:@test/one -->\n`,
    ],
    [
      "an indented package marker",
      `${MD[0]}\n${MD[1]}\n  <!-- BEGIN:@test/one -->\n<!-- END:@test/one -->\n`,
    ],
  ])("malformed package markers (%s) refuse and change nothing", async (_n, text) => {
    write("CLAUDE.md", text);
    const before = snapshot();
    await expect(sync(dir, [...CORE, one()])).rejects.toThrow(/CLAUDE\.md/);
    expect(snapshot()).toEqual(before);
  });
});

describe("the core's blocks", () => {
  test("name no sign-in or mail variable", async () => {
    await syncBlocks(dir);
    for (const t of TARGETS) {
      expect(read(t), t).not.toMatch(
        /BETTER_AUTH_SECRET|GOOGLE_CLIENT_|RESEND_API_KEY|EMAIL_FROM|MAGIC_LINK_SINK_PATH/,
      );
      expect(read(t), t).not.toMatch(/Better Auth|Resend|magic link|user:create|user:role/i);
    }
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

  /** An app, in a folder of its own, that lists the package `@test/one` (its factory gives `composed`). */
  function listing(composed: StackPackage) {
    const root = layout([{ name: composed.name, version: STACK_PACKAGE.version }]);
    const t = fakeCli();
    t.deps.cwd = root;
    t.deps.importModule = async () => ({ default: () => composed });
    const text = (name: string) => readFileSync(join(root, name), "utf8");
    return { ...t, root, text };
  }

  test("writes the blocks of the packages package.json lists", async () => {
    const t = listing(blockPackage("@test/one", { "CLAUDE.md": "one rules\n" }));
    expect(await runCli(["sync-blocks"], t.deps)).toBe(0);
    expect(markers(t.text("CLAUDE.md"))).toEqual([
      "BEGIN:stack",
      "END:stack",
      "BEGIN:@test/one",
      "END:@test/one",
    ]);
    expect(await runCli(["sync-blocks", "--check"], t.deps)).toBe(0);
  });

  test("says each block it removes, with the package and the file", async () => {
    const t = listing(
      blockPackage("@test/one", { "CLAUDE.md": "one rules\n", ".gitignore": "one.log\n" }),
    );
    expect(await runCli(["sync-blocks"], t.deps)).toBe(0);
    expect(t.out.filter((line) => line.startsWith("removed"))).toEqual([]);

    writeFileSync(join(t.root, "package.json"), JSON.stringify({ dependencies: {} }));
    t.out.length = 0;
    expect(await runCli(["sync-blocks"], t.deps)).toBe(0);
    expect(t.out).toEqual([
      "removed @test/one's block from CLAUDE.md",
      "removed @test/one's block from .gitignore",
      "updated CLAUDE.md",
      "updated .gitignore",
    ]);
    expect(t.text("CLAUDE.md")).not.toContain("@test/one");
  });

  test("malformed markers exit 1 with the file name", async () => {
    write("AGENTS.md", `${MD[0]}\n`);
    const r = await run([]);
    expect(r.code).toBe(1);
    expect(r.err.join("\n")).toContain("AGENTS.md");
  });
});
