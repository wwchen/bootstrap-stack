import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runCli } from "../src/cli/index.ts";
import type { Command, CommandContext, StackPackage } from "../src/stack/contracts.ts";
import { defineStack } from "../src/stack/contracts.ts";
import { fakeCli, NO_CONFIG_NOTE } from "./helpers/fake-cli.ts";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "stack-host-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** A CLI in `dir` with no stack.config.ts. */
function app() {
  const t = fakeCli();
  t.deps.cwd = dir;
  return t;
}

/** A CLI in `dir` whose stack.config.ts default-exports `config` (or whatever `load` returns). */
function withConfig(load: () => Record<string, unknown>) {
  const t = app();
  writeFileSync(join(dir, "stack.config.ts"), "");
  const imported: string[] = [];
  t.deps.importModule = async (specifier) => {
    imported.push(specifier);
    return load();
  };
  return { ...t, imported };
}

/**
 * Writes the app's package.json with `dependencies` (and `devDependencies`), and an installed package.json under node_modules for each name in `installed`: its `exports`, or the text itself when it is a string that is not an export path.
 */
function depends(
  dependencies: Record<string, string>,
  installed: Record<string, unknown>,
  devDependencies: Record<string, string> = {},
) {
  writeFileSync(join(dir, "package.json"), JSON.stringify({ dependencies, devDependencies }));
  for (const [name, exports] of Object.entries(installed)) {
    const at = join(dir, "node_modules", name);
    mkdirSync(at, { recursive: true });
    const text =
      typeof exports === "string" && !exports.startsWith(".")
        ? exports
        : JSON.stringify({ name, exports });
    writeFileSync(join(at, "package.json"), text);
  }
}

const composing = (...packages: StackPackage[]) =>
  withConfig(() => ({ default: defineStack({ packages }) }));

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

describe("the stack CLI host", () => {
  it("runs a composed package's command with a context naming every package, built-in first", async () => {
    const seen: { ctx?: CommandContext; args?: string[] } = {};
    const t = composing({
      name: "pkg",
      commands: {
        hello: async () => async (ctx, args) => {
          seen.ctx = ctx;
          seen.args = args;
          return 0;
        },
      },
    });
    expect(await runCli(["hello", "a"], t.deps)).toBe(0);
    expect(t.imported).toEqual([`file://${join(dir, "stack.config.ts")}`]);
    expect(seen.args).toEqual(["a"]);
    expect(seen.ctx?.packages.map((p) => p.name)).toEqual(["stack", "pkg"]);
    expect(Object.keys(seen.ctx ?? {}).sort()).toEqual([
      "cwd",
      "env",
      "error",
      "exec",
      "importApp",
      "log",
      "packages",
    ]);
    expect(seen.ctx?.cwd).toBe(dir);
  });

  // A package's command refuses by throwing; the host prints the message alone and exits 1.
  it("answers a composed command that throws with its message and exit 1", async () => {
    const t = composing({
      name: "pkg",
      commands: {
        fail: async () => async () => {
          throw new Error("no such thing. Nothing changed.");
        },
      },
    });
    expect(await runCli(["fail"], t.deps)).toBe(1);
    expect(t.err).toEqual(["no such thing. Nothing changed."]);
  });

  it("refuses a command two packages name, naming both, and runs nothing", async () => {
    const ran: string[] = [];
    const t = composing(pkg("a", ["hello"], ran), pkg("b", ["hello", "other"], ran));
    expect(await runCli(["other"], t.deps)).toBe(1);
    const error = t.err.join("\n");
    expect(error).toContain("hello");
    expect(error).toMatch(/\ba\b/);
    expect(error).toMatch(/\bb\b/);
    expect(ran).toEqual([]);
  });

  it("refuses a composed package that claims a built-in command", async () => {
    const ran: string[] = [];
    const t = composing(pkg("pkg", ["sync-blocks"], ran));
    expect(await runCli(["sync-blocks"], t.deps)).toBe(1);
    const error = t.err.join("\n");
    expect(error).toContain("sync-blocks");
    expect(error).toContain("stack");
    expect(error).toContain("pkg");
    expect(ran).toEqual([]);
    expect(t.out).toEqual([]);
  });

  it("prints every command with its package for an unknown command", async () => {
    const t = composing(pkg("pkg", ["hello"], []));
    expect(await runCli(["nope"], t.deps)).toBe(2);
    const usage = t.err.join("\n");
    expect(usage).toContain("usage: stack <command>");
    expect(usage).toContain("hello  (pkg)");
    expect(usage).toContain("sync-blocks  (stack)");
    expect(usage).not.toContain("composes no packages");
  });

  it("prints the usage when no command is given", async () => {
    const t = composing(pkg("pkg", ["hello"], []));
    expect(await runCli([], t.deps)).toBe(2);
    expect(t.err.join("\n")).toContain("hello  (pkg)");
  });

  it("runs only built-ins without stack.config.ts, and says so once", async () => {
    // An installed stack package goes unnamed: the one line already says nothing is composed.
    depends({ "@scope/mail": "1.0.0" }, { "@scope/mail": { "./stack": "./dist/stack.js" } });
    const ran = app();
    expect(await runCli(["sync-blocks"], ran.deps)).toBe(0);
    expect(ran.err).toEqual([NO_CONFIG_NOTE]);
    expect(ran.out.join("\n")).not.toContain("composes no packages");

    const unknown = app();
    expect(await runCli(["hello"], unknown.deps)).toBe(2);
    const lines = [...unknown.out, ...unknown.err].join("\n").split("\n");
    expect(lines.filter((l) => l.includes("composes no packages"))).toEqual([NO_CONFIG_NOTE]);
    expect(lines).toContain("  sync-blocks  (stack)");
  });

  describe("a stack package the app depends on", () => {
    const warning = (name: string) =>
      `${name} is installed but stack.config.ts does not compose it: add its \`/stack\` entry to \`packages\`, or remove the dependency.`;

    it("is named on stderr when stack.config.ts does not compose it, and the command still runs", async () => {
      depends(
        { "@scope/mail": "1.0.0" },
        {
          "@scope/mail": { ".": "./dist/index.js", "./stack": "./dist/stack.js" },
          "@scope/infra": { "./stack": "./dist/stack.js" },
        },
        { "@scope/infra": "1.0.0" },
      );
      const ran: string[] = [];
      const t = composing(pkg("pkg", ["hello"], ran));
      expect(await runCli(["hello"], t.deps)).toBe(0);
      expect(ran).toEqual(["pkg:hello"]);
      expect(t.err).toEqual([warning("@scope/mail"), warning("@scope/infra")]);
      expect(t.out).toEqual([]);
    });

    it("is not named when stack.config.ts composes it", async () => {
      depends({ "@scope/mail": "1.0.0" }, { "@scope/mail": { "./stack": "./dist/stack.js" } });
      const t = composing(pkg("@scope/mail", ["hello"], []));
      expect(await runCli(["hello"], t.deps)).toBe(0);
      expect(t.err).toEqual([]);
    });

    // The core is the built-in package, named `stack`, and gives no `./stack` entry.
    it("is never the core, or a dependency with no ./stack entry, or one whose manifest is missing or broken", async () => {
      depends(
        {
          "@wwchen/stack": "0.10.0",
          plain: "1.0.0",
          string: "1.0.0",
          missing: "1.0.0",
          broken: "1.0.0",
        },
        {
          "@wwchen/stack": { ".": "./dist/index.js", "./db": "./dist/db/index.js" },
          plain: { ".": "./index.js" },
          string: "./index.js",
          broken: "{ not json",
        },
      );
      const t = composing(pkg("pkg", ["hello"], []));
      expect(await runCli(["hello"], t.deps)).toBe(0);
      expect(t.err).toEqual([]);
    });
  });

  it("reports a stack.config.ts that throws", async () => {
    const t = withConfig(() => {
      throw new Error("Cannot find package '@wwchen/stack-infra'");
    });
    expect(await runCli(["sync-blocks"], t.deps)).toBe(1);
    expect(t.err).toHaveLength(1);
    expect(t.err[0]).toMatch(/^stack\.config\.ts:/);
    expect(t.err[0]).toContain("@wwchen/stack-infra");
    expect(t.out).toEqual([]);
  });

  it("reports a stack.config.ts with no default export", async () => {
    const t = withConfig(() => ({ packages: [] }));
    expect(await runCli(["sync-blocks"], t.deps)).toBe(1);
    expect(t.err).toHaveLength(1);
    expect(t.err[0]).toMatch(/^stack\.config\.ts:/);
    expect(t.out).toEqual([]);
  });

  it("reports defineStack's refusal once, with the file named once", async () => {
    const t = withConfig(() => ({
      default: defineStack({ packages: [pkg("a", [], []), pkg("a", [], [])] }),
    }));
    expect(await runCli(["sync-blocks"], t.deps)).toBe(1);
    expect(t.err).toEqual(["stack.config.ts: two packages are named a"]);
  });

  // A factory listed without its call composes as a package with no commands and no blocks, and sync-blocks would remove its blocks.
  it("refuses every entry that is not a package, one line each, and runs nothing", async () => {
    const ran: string[] = [];
    function infra(): StackPackage {
      return pkg("@scope/infra", ["sync-blocks"], ran);
    }
    const authCommands = (_opts: { auth: unknown }) => pkg("@scope/auth", [], ran);
    const t = withConfig(() => ({
      default: {
        packages: [
          infra,
          null,
          3,
          { commands: {} },
          { name: "" },
          authCommands,
          pkg("ok", [], ran),
        ],
      },
    }));
    expect(await runCli(["sync-blocks"], t.deps)).toBe(1);
    expect(t.err.join("\n").split("\n")).toEqual([
      "stack.config.ts: packages[0] is a function, not a package; call it: `infra()`",
      "stack.config.ts: packages[1] is null, not a package",
      "stack.config.ts: packages[2] is a number, not a package",
      "stack.config.ts: packages[3] has no name: a package is an object with a non-empty string `name`",
      "stack.config.ts: packages[4] has no name: a package is an object with a non-empty string `name`",
      "stack.config.ts: packages[5] is a function, not a package; call it: `authCommands(…)`",
      "Nothing was run.",
    ]);
    expect(t.out).toEqual([]);
    expect(ran).toEqual([]);
  });

  it("loads a command's module only when that command runs", async () => {
    const loaded: string[] = [];
    const t = composing({
      name: "pkg",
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
    });
    expect(await runCli(["hello"], t.deps)).toBe(0);
    expect(loaded).toEqual(["hello"]);
  });

  it("returns the command's exit code", async () => {
    const t = composing({ name: "pkg", commands: { fail: async () => async () => 3 } });
    expect(await runCli(["fail"], t.deps)).toBe(3);
  });
});

describe("defineStack", () => {
  it("returns the config it is given", () => {
    const packages = [pkg("a", [], []), pkg("b", [], [])];
    expect(defineStack({ packages })).toEqual({ packages });
  });

  it("makes a package's factory listed without its call a type error, and leaves refusing it to the CLI", () => {
    const infra = (): StackPackage => pkg("@scope/infra", [], []);
    // @ts-expect-error A factory, not the package it returns.
    expect(defineStack({ packages: [infra] }).packages).toEqual([infra]);
    // A null entry does not throw here; the stack CLI names it.
    expect(() => defineStack({ packages: [null as unknown as StackPackage] })).not.toThrow();
  });

  it("refuses two packages with one name", () => {
    expect(() => defineStack({ packages: [pkg("a", [], []), pkg("a", [], [])] })).toThrow(
      "stack.config.ts: two packages are named a",
    );
  });
});
