import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { builtinPackage } from "../src/cli/builtin.ts";
import { STACK_PACKAGE } from "../src/cli/context.ts";
import { runCli } from "../src/cli/index.ts";
import { ownedOutputs, ownerOf, syncBlocks as sync, syncCommand } from "../src/cli/sync.ts";
import {
  CORE_PACKAGE,
  type CommandContext,
  FILES_RECORD,
  GENERATED,
  type StackPackage,
} from "../src/stack/contracts.ts";
import { fakeCli } from "./helpers/fake-cli.ts";
import { layout, removeLayouts } from "./helpers/layout.ts";

const MD = ["<!-- BEGIN:stack -->", "<!-- END:stack -->"] as const;
const HASH = ["# BEGIN:stack", "# END:stack"] as const;
const TARGETS = ["AGENTS.md", "CLAUDE.md", ".gitignore", ".env.example", ".vercelignore"] as const;

/** The built-in package alone: an app with no `stack.config.ts`. */
const CORE = [builtinPackage()];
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

/** Every file under `root`, by its path relative to it, with its text. */
function tree(root: string): Record<string, string> {
  return Object.fromEntries(
    readdirSync(root, { recursive: true, encoding: "utf8" })
      .filter((path) => statSync(join(root, path)).isFile())
      .sort()
      .map((path) => [path, readFileSync(join(root, path), "utf8")]),
  );
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "sync-"));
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
    expect(assignments).toContain("CRON_SECRET=");
    expect(assignments).not.toContain("DATABASE_URL=");
    expect(assignments.length).toBeGreaterThan(3);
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
    const fresh = mkdtempSync(join(tmpdir(), "sync-fresh-"));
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
    expect(missing.changed.sort()).toEqual([".gitignore", ".vercelignore", "CLAUDE.md"]);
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

// The Vercel CLI never reads `.gitignore`: a deploy run from the app's folder leaves out what `.vercelignore` names.
describe(".vercelignore, from the packages' .gitignore blocks", () => {
  const data = (ignores: string) => blockPackage("@test/data", { ".gitignore": ignores });

  test("holds each package's .gitignore block, as .gitignore does", async () => {
    await sync(dir, [...CORE, data("# Local state\n.state\ncache-*/\n")]);
    expect(read(".vercelignore")).toContain(
      "# BEGIN:@test/data\n# Local state\n.state\ncache-*/\n# END:@test/data\n",
    );
    expect(read(".vercelignore")).toBe(read(".gitignore"));
  });

  test("may be a link to .gitignore: one sync brings both up to date", async () => {
    write(".gitignore", "/drafts\n");
    symlinkSync(".gitignore", join(dir, ".vercelignore"));
    const packages = [...CORE, data(".state/\n")];
    await sync(dir, packages);
    expect((await sync(dir, packages, { check: true })).changed).toEqual([]);
    expect(read(".gitignore")).toContain("\n.state/\n");
    expect(lstatSync(join(dir, ".vercelignore")).isSymbolicLink()).toBe(true);
  });

  test("keeps the app's own lines above and below the blocks", async () => {
    write(
      ".vercelignore",
      "/drafts\n\n# BEGIN:stack\nold\n# END:stack\n\n!vendor/dist\n!vendor/dist/**\n",
    );
    await sync(dir, CORE);
    const out = read(".vercelignore");
    expect(out.startsWith("/drafts\n\n# BEGIN:stack\n")).toBe(true);
    expect(out.endsWith("# END:stack\n\n!vendor/dist\n!vendor/dist/**\n")).toBe(true);
    expect(out).not.toContain("old\n");
  });

  test("--check reports it once a package's .gitignore block has a new line", async () => {
    await sync(dir, [...CORE, data(".state\n")]);
    const { changed } = await sync(dir, [...CORE, data(".state\n.more\n")], { check: true });
    expect(changed).toEqual([".gitignore", ".vercelignore"]);
  });

  test("refuses a package that gives a block for it, and changes nothing", async () => {
    const own = blockPackage("@test/own", { ".gitignore": "x\n" });
    const pkg = {
      ...own,
      blocks: own.blocks?.map((block) => ({ ...block, file: ".vercelignore" })),
    } as unknown as StackPackage;
    const before = snapshot();
    await expect(sync(dir, [...CORE, pkg])).rejects.toThrow(
      "@test/own: sync writes no block into .vercelignore",
    );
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

describe("stack sync", () => {
  /** `stack <command>` in `dir`, an app that lists no stack package. */
  const runAs = async (command: string, args: string[]) => {
    if (tryRead("package.json") === null) write("package.json", "{}\n");
    const out: string[] = [];
    const err: string[] = [];
    const code = await runCli([command, ...args], {
      env: {},
      cwd: dir,
      exec: async () => ({ stdout: "", code: 0 }),
      log: (m) => out.push(m),
      error: (m) => err.push(m),
    });
    return { code, out, err };
  };
  const run = (args: string[]) => runAs("sync", args);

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

  // `sync-blocks` is the name the copier-update workflow and the tests of apps made before 0.11 run.
  test("sync-blocks writes what sync writes, and its --check passes after it", async () => {
    const viaSync = await run([]);
    const written = tree(dir);
    rmSync(dir, { recursive: true, force: true });
    dir = mkdtempSync(join(tmpdir(), "sync-"));
    const viaSecondName = await runAs("sync-blocks", []);
    expect(viaSecondName).toEqual(viaSync);
    expect(tree(dir)).toEqual(written);
    expect(await runAs("sync-blocks", ["--check"])).toEqual({ code: 0, out: [], err: [] });
  });

  test("sync-blocks --check exits 1 and names the stale files, as sync --check does", async () => {
    const viaSecondName = await runAs("sync-blocks", ["--check"]);
    expect(viaSecondName.code).toBe(1);
    expect(viaSecondName).toEqual(await run(["--check"]));
    expect(tryRead("AGENTS.md")).toBeNull();
  });

  test("sync-blocks refuses an argument sync refuses", async () => {
    expect(await runAs("sync-blocks", ["--fix"])).toEqual({
      code: 1,
      out: [],
      err: ["sync: unknown argument --fix"],
    });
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
    expect(await runCli(["sync"], t.deps)).toBe(0);
    expect(markers(t.text("CLAUDE.md"))).toEqual([
      "BEGIN:stack",
      "END:stack",
      "BEGIN:@test/one",
      "END:@test/one",
    ]);
    expect(await runCli(["sync", "--check"], t.deps)).toBe(0);
  });

  test("says each block it removes, with the package and the file", async () => {
    const t = listing(
      blockPackage("@test/one", { "CLAUDE.md": "one rules\n", ".gitignore": "one.log\n" }),
    );
    expect(await runCli(["sync"], t.deps)).toBe(0);
    expect(t.out.filter((line) => line.startsWith("removed"))).toEqual([]);

    writeFileSync(join(t.root, "package.json"), JSON.stringify({ dependencies: {} }));
    t.out.length = 0;
    expect(await runCli(["sync"], t.deps)).toBe(0);
    expect(t.out).toEqual([
      "removed @test/one's block from CLAUDE.md",
      "removed @test/one's block from .gitignore",
      "removed @test/one's block from .vercelignore",
      "updated CLAUDE.md",
      "updated .gitignore",
      "updated .vercelignore",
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

describe("stack sync owned files", () => {
  /** The built-in package without its owned files and runtime pieces, so the records here hold only these tests' packages and the generated modules. */
  const BARE: StackPackage[] = [{ ...builtinPackage(), files: undefined, runtime: undefined }];
  let sources: string;
  beforeEach(() => {
    sources = mkdtempSync(join(tmpdir(), "sync-sources-"));
  });
  afterEach(() => {
    rmSync(sources, { recursive: true, force: true });
  });

  /** A package named `name` that owns `files` (path → text), each shipped as a file under `sources`. */
  function owning(name: string, files: Record<string, string>): StackPackage {
    return {
      name,
      files: Object.entries(files).map(([path, text], index) => {
        const source = join(sources, `${name.replace(/\W/g, "_")}-${index}`);
        writeFileSync(source, text);
        return { path, source: pathToFileURL(source) };
      }),
    };
  }

  /** The core's own files, which every sync writes: its generated modules. */
  const generated = Object.fromEntries(
    Object.values(GENERATED).map((path) => [path, CORE_PACKAGE]),
  );
  /** The record's entries other than the core's. */
  const record = () =>
    Object.fromEntries(
      Object.entries(
        (JSON.parse(read(FILES_RECORD)) as { files: Record<string, string> }).files,
      ).filter(([, owner]) => owner !== CORE_PACKAGE),
    );
  /** The record's text for these files, with the core's generated modules, keys in order. */
  const recordText = (files: Record<string, string>) => {
    const all = { ...generated, ...files };
    const sorted = Object.fromEntries(Object.entries(all).sort(([a], [b]) => (a < b ? -1 : 1)));
    return `${JSON.stringify({ files: sorted }, null, 2)}\n`;
  };
  const run = async (packages: StackPackage[], args: string[] = [], core = BARE) => {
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
      packages: [...core, ...packages],
    };
    const code = await syncCommand(ctx, args);
    return { code, out, err };
  };
  /** The message of the refusal a run ends in, with nothing written. */
  const refusal = async (packages: StackPackage[]) => {
    const failure = await run(packages).then(
      () => undefined,
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(Error);
    return (failure as Error).message;
  };

  test("the built-in package's owner is the core's npm name, every other package's its own", () => {
    expect(ownerOf(CORE[0] as StackPackage)).toBe(CORE_PACKAGE);
    expect(ownerOf({ name: "@test/a" })).toBe("@test/a");
  });

  test("ownedOutputs reads each package's files, in package order", () => {
    const outputs = ownedOutputs([
      owning("@test/a", { "x/a.ts": "a\n" }),
      owning("@test/b", { "b.ts": "b\n" }),
    ]);
    expect(outputs).toEqual([
      { path: "x/a.ts", owner: "@test/a", text: "a\n" },
      { path: "b.ts", owner: "@test/b", text: "b\n" },
    ]);
  });

  test("writes each package's owned files and records them in stack.files.json", async () => {
    const a = owning("@test/a", { "src/x.ts": "x\n", "deep/er/y.txt": "y\n" });
    const r = await run([a]);
    expect(r.code).toBe(0);
    expect(read("src/x.ts")).toBe("x\n");
    expect(read("deep/er/y.txt")).toBe("y\n");
    expect(read(FILES_RECORD)).toBe(
      recordText({ "deep/er/y.txt": "@test/a", "src/x.ts": "@test/a" }),
    );
    expect(r.out).toContain("wrote src/x.ts (@test/a)");
    expect(r.out).toContain("wrote deep/er/y.txt (@test/a)");
    const again = await run([a]);
    expect(again.code).toBe(0);
    expect(again.out.filter((line) => line.startsWith("wrote"))).toEqual([]);
    expect((await run([a], ["--check"])).code).toBe(0);
  });

  test("is stale once stack.config.ts changes", async () => {
    await run([], [], [builtinPackage()]);
    const before = read(GENERATED.settings);
    const changed = [builtinPackage({ allowedOrigins: { images: ["https://a.example"] } })];
    expect(await run([], ["--check"], changed)).toEqual({
      code: 1,
      out: [],
      err: ["stale stack files: src/stack/settings.ts. Run `stack sync`."],
    });
    expect(read(GENERATED.settings)).toBe(before);
  });

  test("records only the core's generated modules when no other package owns a file", async () => {
    expect((await run([])).code).toBe(0);
    expect(read(FILES_RECORD)).toBe(recordText({}));
    expect((await run([], ["--check"])).code).toBe(0);
  });

  test("rewrites a recorded file that differs", async () => {
    await run([owning("@test/a", { "src/x.ts": "one\n" })]);
    write("src/x.ts", "edited\n");
    const r = await run([owning("@test/a", { "src/x.ts": "one\n" })]);
    expect(r.out).toContain("wrote src/x.ts (@test/a)");
    expect(read("src/x.ts")).toBe("one\n");
  });

  test("--check names a recorded file that differs and writes nothing", async () => {
    await run([owning("@test/a", { "src/x.ts": "one\n" })]);
    write("src/x.ts", "edited\n");
    const r = await run([owning("@test/a", { "src/x.ts": "one\n" })], ["--check"]);
    expect(r.code).toBe(1);
    expect(r.err.join("\n")).toContain("src/x.ts");
    expect(read("src/x.ts")).toBe("edited\n");
  });

  test("--check names a missing owned file", async () => {
    const r = await run([owning("@test/a", { "src/x.ts": "one\n" })], ["--check"]);
    expect(r.code).toBe(1);
    expect(r.err.join("\n")).toContain("src/x.ts");
    expect(existsSync(join(dir, "src/x.ts"))).toBe(false);
  });

  test("refuses an existing file it has no record of, names it, and writes nothing at all", async () => {
    mkdirSync(join(dir, "src"));
    write("src/x.ts", "the app's own\n");
    const message = await refusal([owning("@test/a", { "a.ts": "a\n", "src/x.ts": "x\n" })]);
    expect(message).toContain(
      "src/x.ts exists and the stack does not own it: move your code out of it or delete it, then run `stack sync`.",
    );
    expect(message.split("\n").at(-1)).toBe("Nothing was run.");
    expect(read("src/x.ts")).toBe("the app's own\n");
    expect(existsSync(join(dir, "a.ts"))).toBe(false);
    expect(existsSync(join(dir, FILES_RECORD))).toBe(false);
    for (const t of TARGETS) expect(tryRead(t), t).toBeNull();
  });

  test("--check refuses an unrecorded existing file too", async () => {
    write("x.ts", "mine\n");
    await expect(run([owning("@test/a", { "x.ts": "x\n" })], ["--check"])).rejects.toThrow(
      /x\.ts exists and the stack does not own it/,
    );
  });

  test("deletes a recorded file whose package is gone, drops its record entry, and says so", async () => {
    await run([owning("@scope/gone", { "src/x.ts": "x\n" }), owning("@test/a", { "a.ts": "a\n" })]);
    const r = await run([owning("@test/a", { "a.ts": "a\n" })]);
    expect(r.out).toContain("deleted src/x.ts (@scope/gone)");
    expect(existsSync(join(dir, "src/x.ts"))).toBe(false);
    expect(record()).toEqual({ "a.ts": "@test/a" });
  });

  test("drops a package's last entry from the record, leaving the core's", async () => {
    await run([owning("@scope/gone", { "src/x.ts": "x\n" })]);
    expect(record()).toEqual({ "src/x.ts": "@scope/gone" });
    const r = await run([]);
    expect(r.out).toContain("deleted src/x.ts (@scope/gone)");
    expect(read(FILES_RECORD)).toBe(recordText({}));
    expect((await run([], ["--check"])).code).toBe(0);
  });

  test("drops the record entry of a recorded file that is already gone", async () => {
    await run([owning("@scope/gone", { "src/x.ts": "x\n" }), owning("@test/a", { "a.ts": "a\n" })]);
    rmSync(join(dir, "src/x.ts"));
    await run([owning("@test/a", { "a.ts": "a\n" })]);
    expect(record()).toEqual({ "a.ts": "@test/a" });
  });

  test("--check names a file to delete and deletes nothing", async () => {
    await run([owning("@scope/gone", { "src/x.ts": "x\n" })]);
    const r = await run([], ["--check"]);
    expect(r.code).toBe(1);
    expect(r.err.join("\n")).toContain("src/x.ts");
    expect(read("src/x.ts")).toBe("x\n");
    expect(record()).toEqual({ "src/x.ts": "@scope/gone" });
  });

  test("a recorded path another package now ships is rewritten and recorded under its owner", async () => {
    await run([owning("@scope/old", { "src/x.ts": "old\n" })]);
    await run([owning("@test/a", { "src/x.ts": "new\n" })]);
    expect(read("src/x.ts")).toBe("new\n");
    expect(record()).toEqual({ "src/x.ts": "@test/a" });
  });

  test("hands a path recorded to @wwchen/stack to the package that claims it now", async () => {
    mkdirSync(join(dir, ".claude/rules"), { recursive: true });
    write(".claude/rules/stack-ui.md", "the old text\n");
    write(FILES_RECORD, recordText({ ".claude/rules/stack-ui.md": CORE_PACKAGE }));
    const r = await run([
      owning("@wwchen/stack-fe", { ".claude/rules/stack-ui.md": "the new text\n" }),
    ]);
    expect(r.code).toBe(0);
    expect(read(".claude/rules/stack-ui.md")).toBe("the new text\n");
    expect(record()).toEqual({ ".claude/rules/stack-ui.md": "@wwchen/stack-fe" });
  });

  test("deletes a recorded file its package no longer ships", async () => {
    await run([owning("@test/a", { "keep.ts": "k\n", "drop.ts": "d\n" })]);
    const r = await run([owning("@test/a", { "keep.ts": "k\n" })]);
    expect(r.out).toContain("deleted drop.ts (@test/a)");
    expect(existsSync(join(dir, "drop.ts"))).toBe(false);
    expect(record()).toEqual({ "keep.ts": "@test/a" });
  });

  test("leaves every file the record does not name alone, the package's own scaffold included", async () => {
    mkdirSync(join(dir, "src"));
    write("src/scaffold.ts", "scaffolded once, the app's now\n");
    write("notes.md", "mine\n");
    await run([owning("@test/a", { "src/x.ts": "x\n" })]);
    await run([]);
    expect(read("src/scaffold.ts")).toBe("scaffolded once, the app's now\n");
    expect(read("notes.md")).toBe("mine\n");
  });

  test("refuses two packages owning one path, naming both, and writes nothing", async () => {
    const message = await refusal([
      owning("@test/a", { "src/x.ts": "a\n", "only-a.ts": "a\n" }),
      owning("@test/b", { "src/x.ts": "b\n" }),
    ]);
    expect(message).toContain("src/x.ts");
    expect(message).toContain("@test/a");
    expect(message).toContain("@test/b");
    expect(existsSync(join(dir, "only-a.ts"))).toBe(false);
    expect(existsSync(join(dir, FILES_RECORD))).toBe(false);
    for (const t of TARGETS) expect(tryRead(t), t).toBeNull();
  });

  test.each([
    ["an absolute path", "/etc/x.ts"],
    ["a path with a .. segment", "src/../../x.ts"],
    ["a path with a backslash", "src\\x.ts"],
    ["the record file", FILES_RECORD],
  ])("refuses %s, naming the package, and writes nothing", async (_name, path) => {
    const message = await refusal([owning("@test/a", { "fine.ts": "f\n", [path]: "x\n" })]);
    expect(message).toContain("@test/a");
    expect(message).toContain(path);
    expect(message.split("\n").at(-1)).toBe("Nothing was run.");
    expect(existsSync(join(dir, "fine.ts"))).toBe(false);
    expect(existsSync(join(dir, FILES_RECORD))).toBe(false);
  });

  test("refuses a dangling symlink at an owned path and never creates its target", async () => {
    const outside = join(sources, "outside.txt");
    symlinkSync(outside, join(dir, "x.ts"));
    const message = await refusal([owning("@test/a", { "x.ts": "x\n", "other.ts": "o\n" })]);
    expect(message).toContain("x.ts");
    expect(existsSync(outside)).toBe(false);
    expect(existsSync(join(dir, "other.ts"))).toBe(false);
    expect(existsSync(join(dir, FILES_RECORD))).toBe(false);
  });

  test("refuses a symlink to a real file at an owned path, recorded or not", async () => {
    const target = join(sources, "real.txt");
    writeFileSync(target, "real\n");
    symlinkSync(target, join(dir, "x.ts"));
    await refusal([owning("@test/a", { "x.ts": "x\n" })]);
    write(FILES_RECORD, recordText({ "x.ts": "@test/a" }));
    await refusal([owning("@test/a", { "x.ts": "x\n" })]);
    expect(readFileSync(target, "utf8")).toBe("real\n");
  });

  test("refuses a recorded path that is a directory, without deleting it", async () => {
    mkdirSync(join(dir, "x.ts"));
    write(FILES_RECORD, recordText({ "x.ts": "@scope/gone" }));
    expect(await refusal([])).toContain("x.ts");
    expect(existsSync(join(dir, "x.ts"))).toBe(true);
  });

  test.each(TARGETS)("refuses a package owning %s, naming it, and writes nothing", async (file) => {
    const message = await refusal([owning("@test/a", { [file]: "x\n", "fine.ts": "f\n" })]);
    expect(message).toContain("@test/a");
    expect(message).toContain(file);
    expect(existsSync(join(dir, "fine.ts"))).toBe(false);
    for (const t of TARGETS) expect(tryRead(t), t).toBeNull();
  });

  test("a record without a files object is refused as malformed", async () => {
    write(FILES_RECORD, `${JSON.stringify({ "x.ts": "@test/a" })}\n`);
    expect(await refusal([])).toContain(FILES_RECORD);
  });

  test("reports every refusal together", async () => {
    write("a.ts", "mine\n");
    const message = await refusal([owning("@test/a", { "a.ts": "a\n", "/abs.ts": "b\n" })]);
    expect(message).toContain("a.ts exists and the stack does not own it");
    expect(message).toContain("/abs.ts");
  });

  test("--check fails on a missing stack.files.json", async () => {
    const r = await run([owning("@test/a", { "src/x.ts": "x\n" })], ["--check"]);
    expect(r.code).toBe(1);
    expect(r.err.join("\n")).toContain(FILES_RECORD);
    expect(existsSync(join(dir, FILES_RECORD))).toBe(false);
  });

  test("--check fails on a stale stack.files.json", async () => {
    const a = owning("@test/a", { "src/x.ts": "x\n" });
    await run([a]);
    write(FILES_RECORD, recordText({ "src/x.ts": "@test/other" }));
    const r = await run([a], ["--check"]);
    expect(r.code).toBe(1);
    expect(r.err.join("\n")).toContain(FILES_RECORD);
    expect(record()).toEqual({ "src/x.ts": "@test/other" });
  });

  test("a stale record is rewritten by a sync", async () => {
    const a = owning("@test/a", { "src/x.ts": "x\n" });
    await run([a]);
    write(FILES_RECORD, recordText({ "src/x.ts": "@test/other" }));
    await run([a]);
    expect(record()).toEqual({ "src/x.ts": "@test/a" });
  });
});
