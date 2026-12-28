import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { STACK_PACKAGE } from "../src/cli/context.ts";
import { runCli } from "../src/cli/index.ts";
import type { Command, CommandContext, StackPackage } from "../src/stack/contracts.ts";
import { defineStack, GENERATED } from "../src/stack/contracts.ts";
import { coreSettings } from "../src/stack/core-settings.ts";
import { fakeCli } from "./helpers/fake-cli.ts";
import { layout, removeLayouts } from "./helpers/layout.ts";

afterEach(removeLayouts);

/** What a fake package's `./stack` entry exports as its default: anything, so a test can break the contract. */
type Entries = Record<string, unknown>;

/**
 * A CLI in an app whose package.json lists each name of `entries` (installed at the core's version, so `discover` accepts them), and whose `./stack` entries `importModule` answers with the default export `entries` gives. `config` is the default export's module for the app's stack.config.ts, which is written only when given.
 */
function composing(
  entries: Entries,
  options: {
    config?: () => Record<string, unknown>;
    peers?: Record<string, string[]>;
  } = {},
) {
  const root = layout(
    Object.keys(entries).map((name) => ({
      name,
      version: STACK_PACKAGE.version,
      peers: options.peers?.[name],
    })),
  );
  const t = fakeCli();
  t.deps.cwd = root;
  const imported: string[] = [];
  t.deps.importModule = async (specifier) => {
    imported.push(specifier);
    if (specifier.endsWith("/stack.config.ts") && options.config) return options.config();
    const name = Object.keys(entries).find((n) =>
      specifier.endsWith(`/node_modules/${n}/dist/stack.js`),
    );
    if (name === undefined) throw new Error(`unexpected import ${specifier}`);
    return { default: entries[name] };
  };
  if (options.config) writeFileSync(join(root, "stack.config.ts"), "");
  return { ...t, root, imported };
}

/** A package `name` whose commands each record that they ran. */
function pkg(name: string, commands: string[], ran: string[]): StackPackage {
  return {
    name,
    commands: Object.fromEntries(
      commands.map((c) => [
        c,
        async (): Promise<Command> => async () => {
          ran.push(`${name}:${c}`);
          return 0;
        },
      ]),
    ),
  };
}

/** A package whose `hello` asks for a hidden key and keeps the answer in `answers`. */
const asking = (answers: (string | undefined)[]): StackPackage => ({
  name: "@scope/a",
  commands: {
    hello: async () => async (ctx) => {
      answers.push(await ctx.ask("Key? ", { hidden: true }));
      return 0;
    },
  },
});

/** A factory for `package`, which ignores its settings. */
const factoryOf = (package_: StackPackage) => () => package_;

describe("the stack CLI host", () => {
  it("runs a listed package's command, with a context naming every package, built-in first, in discovery order", async () => {
    const seen: { ctx?: CommandContext; args?: string[] } = {};
    const t = composing(
      {
        "@scope/a": factoryOf({
          name: "@scope/a",
          commands: {
            hello: async () => async (ctx, args) => {
              seen.ctx = ctx;
              seen.args = args;
              return 0;
            },
          },
        }),
        "@scope/b": factoryOf({ name: "@scope/b" }),
        "@scope/c": factoryOf({ name: "@scope/c" }),
      },
      { peers: { "@scope/a": ["@scope/c"] } },
    );
    expect(await runCli(["hello", "x"], t.deps)).toBe(0);
    expect(seen.args).toEqual(["x"]);
    expect(seen.ctx?.packages.map((p) => p.name)).toEqual([
      "stack",
      "@scope/b",
      "@scope/c",
      "@scope/a",
    ]);
    expect(Object.keys(seen.ctx ?? {}).sort()).toEqual([
      "ask",
      "cwd",
      "env",
      "error",
      "exec",
      "importApp",
      "log",
      "packages",
    ]);
    expect(seen.ctx?.cwd).toBe(t.root);
    expect(t.imported).toHaveLength(3);
    expect(t.err).toEqual([]);
  });

  it("hands a command the question", async () => {
    const answers: (string | undefined)[] = [];
    const t = composing({ "@scope/a": factoryOf(asking(answers)) });
    const asked: unknown[] = [];
    t.deps.ask = async (question, options) => {
      asked.push([question, options]);
      return "typed";
    };
    expect(await runCli(["hello"], t.deps)).toBe(0);
    expect(asked).toEqual([["Key? ", { hidden: true }]]);
    expect(answers).toEqual(["typed"]);
  });

  it("answers undefined without one", async () => {
    const answers: (string | undefined)[] = [];
    const t = composing({ "@scope/a": factoryOf(asking(answers)) });
    expect(await runCli(["hello"], t.deps)).toBe(0);
    expect(answers).toEqual([undefined]);
  });

  it("runs with no stack.config.ts and says nothing on stderr", async () => {
    const t = composing({ "@scope/a": factoryOf(pkg("@scope/a", ["hello"], [])) });
    expect(await runCli(["sync"], t.deps)).toBe(0);
    expect(t.err).toEqual([]);
    expect(t.imported.some((s) => s.endsWith("stack.config.ts"))).toBe(false);
  });

  it("passes a package its settings from stack.config.ts, and undefined without them", async () => {
    const received: Record<string, unknown> = {};
    const record = (name: string) => (settings: unknown) => {
      received[name] = settings;
      return { name };
    };
    const t = composing(
      { "@scope/a": record("@scope/a"), "@scope/b": record("@scope/b") },
      {
        config: () => ({
          default: defineStack({ settings: [{ package: "@scope/a", settings: { n: 1 } }] }),
        }),
      },
    );
    expect(await runCli(["sync"], t.deps)).toBe(0);
    expect(received).toEqual({ "@scope/a": { n: 1 }, "@scope/b": undefined });
    expect("@scope/b" in received).toBe(true);
  });

  it("builds the core from its settings in stack.config.ts, which `stack sync` writes for the running app", async () => {
    const t = composing(
      {},
      {
        config: () => ({
          default: defineStack({
            settings: [
              coreSettings({ allowedOrigins: { images: ["https://images.example.com"] } }),
            ],
          }),
        }),
      },
    );
    expect(await runCli(["sync"], t.deps)).toBe(0);
    expect(t.err).toEqual([]);
    expect(readFileSync(join(t.root, GENERATED.settings), "utf8")).toContain(
      '    images: ["https://images.example.com"],\n',
    );
  });

  it("allows no other origin in an app with no stack.config.ts", async () => {
    const t = composing({});
    expect(await runCli(["sync"], t.deps)).toBe(0);
    expect(readFileSync(join(t.root, GENERATED.settings), "utf8")).toContain(
      "  allowedOrigins: {},\n",
    );
  });

  it("reports the core's refusal of its settings beside another package's problem, and runs nothing", async () => {
    const t = composing(
      { "@scope/a": () => 3 },
      {
        config: () => ({
          default: defineStack({
            settings: [coreSettings({ allowedOrigins: { images: ["https://a.example/"] } })],
          }),
        }),
      },
    );
    expect(await runCli(["sync"], t.deps)).toBe(1);
    expect(t.err.join("\n").split("\n")).toEqual([
      '@wwchen/stack: stack.config.ts: coreSettings allowedOrigins.images "https://a.example/" is not an origin: write "https://a.example".',
      "@scope/a: its factory returned a number, not a package: return an object named @scope/a.",
      "Nothing was run.",
    ]);
    expect(t.out).toEqual([]);
  });

  it("refuses settings for a package the app does not list", async () => {
    const t = composing(
      { "@scope/a": factoryOf({ name: "@scope/a" }) },
      {
        config: () => ({
          default: defineStack({ settings: [{ package: "@scope/x", settings: {} }] }),
        }),
      },
    );
    expect(await runCli(["sync"], t.deps)).toBe(1);
    expect(t.err).toEqual([
      "stack.config.ts: settings for @scope/x, which package.json does not list.\nNothing was run.",
    ]);
    expect(t.out).toEqual([]);
  });

  it("reports a factory that throws as `<package>: <message>`, and runs nothing", async () => {
    const ran: string[] = [];
    const t = composing({
      "@scope/a": () => {
        throw new Error("needs its settings in stack.config.ts");
      },
      "@scope/b": factoryOf(pkg("@scope/b", ["hello"], ran)),
    });
    expect(await runCli(["hello"], t.deps)).toBe(1);
    expect(t.err).toEqual(["@scope/a: needs its settings in stack.config.ts\nNothing was run."]);
    expect(ran).toEqual([]);
    expect(t.out).toEqual([]);
  });

  it("refuses a default export that is not a function, a result that is not a package, and a result named other than its package", async () => {
    const ran: string[] = [];
    const t = composing({
      "@scope/a": { name: "@scope/a" },
      "@scope/b": () => 3,
      "@scope/c": () => ({ name: "other" }),
      "@scope/d": () => null,
      "@scope/e": factoryOf(pkg("@scope/e", ["hello"], ran)),
    });
    expect(await runCli(["hello"], t.deps)).toBe(1);
    expect(t.err.join("\n").split("\n")).toEqual([
      "@scope/a: its ./stack entry's default export is not a function: export the package's factory as the default.",
      "@scope/b: its factory returned a number, not a package: return an object named @scope/b.",
      '@scope/c: its factory returned a package named "other": name it @scope/c, as package.json does.',
      "@scope/d: its factory returned null, not a package: return an object named @scope/d.",
      "Nothing was run.",
    ]);
    expect(ran).toEqual([]);
  });

  it("reports a stack.config.ts whose default export lists packages", async () => {
    const t = composing(
      { "@scope/a": factoryOf({ name: "@scope/a" }) },
      { config: () => ({ default: { packages: [] } }) },
    );
    expect(await runCli(["sync"], t.deps)).toBe(1);
    expect(t.err).toEqual([
      "stack.config.ts: its default export lists packages, which come from package.json: export `defineStack({ settings })`. `pnpm dlx @wwchen/stack-upgrade` rewrites it.",
    ]);
    expect(t.out).toEqual([]);
  });

  it("points a 0.10 stack.config.ts at the upgrade when its factory import does not link", async () => {
    const t = composing(
      {},
      {
        config: () => {
          throw new SyntaxError(
            "The requested module '@wwchen/stack-infra/stack' does not provide an export named 'infra'",
          );
        },
      },
    );
    expect(await runCli(["sync"], t.deps)).toBe(1);
    expect(t.err).toEqual([
      "stack.config.ts: infra is not an export of @wwchen/stack-infra/stack: a stack.config.ts from 0.10 imports packages' factories by name and lists packages, which come from package.json: export `defineStack({ settings })`. `pnpm dlx @wwchen/stack-upgrade` rewrites it.",
    ]);
  });

  // Vitest transforms `import()`, so the link error is taken from a real Node process and handed to the host.
  it("points a real 0.10 stack.config.ts at the upgrade, with the error Node itself throws", async () => {
    const root = layout([{ name: "@wwchen/stack-infra", version: STACK_PACKAGE.version }]);
    writeFileSync(
      join(root, "stack.config.ts"),
      'import { infra } from "@wwchen/stack-infra/stack";\nexport default { packages: [infra()] };\n',
    );
    const file = pathToFileURL(join(root, "stack.config.ts")).href;
    const script = `import(${JSON.stringify(file)}).catch((e) => { process.stdout.write(e.message); });`;
    const message = execFileSync(process.execPath, ["-e", script], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    expect(message).toContain("does not provide an export named 'infra'");
    const t = fakeCli();
    t.deps.cwd = root;
    t.deps.importModule = async () => {
      throw new SyntaxError(message);
    };
    expect(await runCli(["sync"], t.deps)).toBe(1);
    expect(t.err).toHaveLength(1);
    expect(t.err[0]).toContain("pnpm dlx @wwchen/stack-upgrade");
    expect(t.err[0]).toContain("infra is not an export of @wwchen/stack-infra/stack");
  });

  it("reports a settings entry its package's helper did not make", async () => {
    const t = composing(
      { "@scope/a": factoryOf({ name: "@scope/a" }) },
      { config: () => ({ default: { settings: [3, { settings: {} }] } }) },
    );
    expect(await runCli(["sync"], t.deps)).toBe(1);
    expect(t.err.join("\n").split("\n")).toEqual([
      "stack.config.ts: settings[0] is not a package's settings: make it with the package's helper, `{ package, settings }`.",
      "stack.config.ts: settings[1] is not a package's settings: make it with the package's helper, `{ package, settings }`.",
      "Nothing was run.",
    ]);
  });

  // A package's command refuses by throwing; the host prints the message alone and exits 1.
  it("answers a listed command that throws with its message and exit 1", async () => {
    const t = composing({
      "@scope/a": factoryOf({
        name: "@scope/a",
        commands: {
          fail: async () => async () => {
            throw new Error("no such thing. Nothing changed.");
          },
        },
      }),
    });
    expect(await runCli(["fail"], t.deps)).toBe(1);
    expect(t.err).toEqual(["no such thing. Nothing changed."]);
  });

  describe("a command's error with a cause", () => {
    /** What the CLI prints of `error`, which a command throws. */
    async function printed(error: Error): Promise<string[]> {
      const fail = async () => {
        throw error;
      };
      const given = { name: "@scope/a", commands: { fail: async () => fail } };
      const t = composing({ "@scope/a": factoryOf(given) });
      expect(await runCli(["fail"], t.deps)).toBe(1);
      return t.err;
    }
    // As drizzle puts it.
    const QUERY = 'Failed query: select "id" from "user"\nparams: ';
    const queryFailed = (cause: unknown) => new Error(QUERY, { cause });
    const coded = (error: Error, code: string) => Object.assign(error, { code });

    it("prints the cause's message on one more line, and no stack", async () => {
      const cause = coded(new Error("getaddrinfo ENOTFOUND db.example.com"), "ENOTFOUND");
      expect(await printed(queryFailed(cause))).toEqual([
        QUERY,
        "Reason: getaddrinfo ENOTFOUND db.example.com",
      ]);
      expect(
        await printed(queryFailed(new Error("no such table\n    at query (db.js:1)"))),
      ).toEqual([QUERY, "Reason: no such table"]);
    });

    // Node tries each of localhost's addresses, and its error for them all has no message.
    it("prints the cause's code when its message is empty", async () => {
      const refused = coded(
        new AggregateError([new Error("connect ECONNREFUSED ::1:5432")]),
        "ECONNREFUSED",
      );
      expect(await printed(queryFailed(refused))).toEqual([QUERY, "Reason: ECONNREFUSED"]);
    });

    it("prints nothing more when the message has it, or the cause says nothing", async () => {
      const cause = new Error("connection refused");
      const whole = new Error("The database cannot be reached: connection refused.", { cause });
      expect(await printed(whole)).toEqual([whole.message]);
      for (const silent of [new Error(""), undefined, null, "a word"]) {
        expect(await printed(queryFailed(silent))).toEqual([QUERY]);
      }
    });

    it.each([
      // Neon's driver, given a string that is no URL.
      [
        "Database connection string provided to neon() is not a valid URL (connection string: host=db password=hidden)",
        "Reason: Database connection string provided to neon() is not a valid URL (…",
      ],
      ["cannot use 'postgresql://owner:hidden@db .example.com/app'", "Reason: cannot use …"],
      ["postgres://owner:hidden@db.example.com/app is not reachable", "Reason: …"],
    ])("never prints a connection string: %s", async (message, line) => {
      expect(await printed(queryFailed(new Error(message)))).toEqual([QUERY, line]);
    });
  });

  it("refuses a command two packages name, naming both, and runs nothing", async () => {
    const ran: string[] = [];
    const t = composing({
      "@scope/a": factoryOf(pkg("@scope/a", ["hello"], ran)),
      "@scope/b": factoryOf(pkg("@scope/b", ["hello", "other"], ran)),
    });
    expect(await runCli(["other"], t.deps)).toBe(1);
    expect(t.err).toEqual([
      "more than one package gives the command hello: @scope/a, @scope/b. Remove all but one of them from package.json's dependencies; nothing was run.",
    ]);
    expect(ran).toEqual([]);
  });

  it("refuses a listed package that claims a built-in command", async () => {
    const ran: string[] = [];
    const t = composing({ "@scope/a": factoryOf(pkg("@scope/a", ["sync"], ran)) });
    expect(await runCli(["sync"], t.deps)).toBe(1);
    expect(t.err).toEqual([
      "sync is a command of the stack itself, and @scope/a gives it too: remove it from package.json's dependencies; nothing was run.",
    ]);
    expect(ran).toEqual([]);
    expect(t.out).toEqual([]);
  });

  it("refuses a listed package that claims sync's second name, as it refuses sync", async () => {
    const ran: string[] = [];
    const t = composing({ "@scope/a": factoryOf(pkg("@scope/a", ["sync-blocks"], ran)) });
    expect(await runCli(["sync-blocks"], t.deps)).toBe(1);
    expect(t.err).toEqual([
      "sync-blocks is a command of the stack itself, and @scope/a gives it too: remove it from package.json's dependencies; nothing was run.",
    ]);
    expect(ran).toEqual([]);
  });

  it("prints every command with its package for an unknown command", async () => {
    const t = composing({ "@scope/a": factoryOf(pkg("@scope/a", ["hello"], [])) });
    expect(await runCli(["nope"], t.deps)).toBe(2);
    const usage = t.err.join("\n");
    expect(usage).toContain("usage: stack <command>");
    expect(usage).toContain("hello  (@scope/a)");
    expect(usage).toContain("sync  (stack)");
  });

  it("lists sync once, under that name, and runs it under its second name too", async () => {
    const t = composing({});
    expect(await runCli([], t.deps)).toBe(2);
    expect(t.err.join("\n").split("\n")).toEqual([
      "usage: stack <command>",
      "  check  (stack)",
      "  sync  (stack)",
    ]);
    t.err.length = 0;
    expect(await runCli(["sync", "--check"], t.deps)).toBe(1);
    const viaSync = t.err.splice(0);
    expect(viaSync.join("\n")).toContain("stale stack blocks: AGENTS.md");
    expect(await runCli(["sync-blocks", "--check"], t.deps)).toBe(1);
    expect(t.err).toEqual(viaSync);
  });

  it("prints the usage when no command is given", async () => {
    const t = composing({ "@scope/a": factoryOf(pkg("@scope/a", ["hello"], [])) });
    expect(await runCli([], t.deps)).toBe(2);
    expect(t.err.join("\n")).toContain("hello  (@scope/a)");
  });

  it("reports a stack.config.ts that throws", async () => {
    const t = composing(
      {},
      {
        config: () => {
          throw new Error("Cannot find package '@wwchen/stack-infra'");
        },
      },
    );
    expect(await runCli(["sync"], t.deps)).toBe(1);
    expect(t.err).toHaveLength(1);
    expect(t.err[0]).toMatch(/^stack\.config\.ts:/);
    expect(t.err[0]).toContain("@wwchen/stack-infra");
    expect(t.out).toEqual([]);
  });

  it("reports a stack.config.ts with no default export", async () => {
    const t = composing({}, { config: () => ({ settings: [] }) });
    expect(await runCli(["sync"], t.deps)).toBe(1);
    expect(t.err).toHaveLength(1);
    expect(t.err[0]).toMatch(/^stack\.config\.ts:/);
    expect(t.out).toEqual([]);
  });

  it("reports defineStack's refusal once, with the file named once", async () => {
    const t = composing(
      {},
      {
        config: () => ({
          default: defineStack({
            settings: [
              { package: "a", settings: 1 },
              { package: "a", settings: 2 },
            ],
          }),
        }),
      },
    );
    expect(await runCli(["sync"], t.deps)).toBe(1);
    expect(t.err).toEqual(["stack.config.ts: two settings for a"]);
  });

  it("refuses two settings for one package in a config that defineStack did not make", async () => {
    const settings = [
      { package: "@scope/a", settings: 1 },
      { package: "@scope/a", settings: 2 },
    ];
    const t = composing(
      { "@scope/a": factoryOf({ name: "@scope/a" }) },
      { config: () => ({ default: { settings } }) },
    );
    expect(await runCli(["sync"], t.deps)).toBe(1);
    expect(t.err).toEqual(["stack.config.ts: two settings for @scope/a"]);
    expect(t.out).toEqual([]);
  });

  it("loads a command's module only when that command runs", async () => {
    const loaded: string[] = [];
    const t = composing({
      "@scope/a": factoryOf({
        name: "@scope/a",
        commands: {
          hello: async () => {
            loaded.push("hello");
            return async () => 0;
          },
          other: async () => {
            loaded.push("other");
            return async () => 0;
          },
        },
      }),
    });
    expect(await runCli(["hello"], t.deps)).toBe(0);
    expect(loaded).toEqual(["hello"]);
  });

  it("returns the command's exit code", async () => {
    const t = composing({
      "@scope/a": factoryOf({ name: "@scope/a", commands: { fail: async () => async () => 3 } }),
    });
    expect(await runCli(["fail"], t.deps)).toBe(3);
  });

  it("refuses a folder with no package.json, naming it and the fix, and writes nothing", async () => {
    const dir = mkdtempSync(join(tmpdir(), "no-app-"));
    try {
      const t = fakeCli();
      t.deps.cwd = dir;
      expect(await runCli(["sync"], t.deps)).toBe(1);
      expect(t.err).toEqual([`${dir} has no package.json: run \`stack\` from the app's root.`]);
      expect(t.out).toEqual([]);
      expect(readdirSync(dir)).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("reports what discover refuses as it says it, and imports nothing", async () => {
    const t = composing({ "@scope/a": factoryOf({ name: "@scope/a" }) });
    writeFileSync(
      join(t.root, "package.json"),
      JSON.stringify({ dependencies: { "@scope/missing": "1.0.0" } }),
    );
    expect(await runCli(["sync"], t.deps)).toBe(1);
    expect(t.err).toEqual([
      "@scope/missing is in package.json but not installed: run `pnpm install`.",
    ]);
    expect(t.imported).toEqual([]);
  });
});
