// The `stack` CLI host: it composes the built-in package with the stack packages the app's package.json lists, each built from the settings `stack.config.ts` gives it (a listed one by its `./stack` entry's factory), refuses a command two packages claim, and runs the one command asked for.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  BUILTIN_PACKAGE,
  CORE_PACKAGE,
  type CommandContext,
  defineStack,
  type PackageSettings,
  STACK_CONFIG_FILE,
  type StackPackage,
} from "../stack/contracts.ts";
import type { CoreSettings } from "../stack/core-settings.ts";
import { builtinPackage, SYNC_SECOND_NAME } from "./builtin.ts";
import { type Cli, CliError, importApp, STACK_PACKAGE } from "./context.ts";
import { discover } from "./discover.ts";

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** What a value is, for a message: `null`, or its `typeof`, with its article. */
const describeValue = (value: unknown) =>
  value === null ? "null" : `${/^[aeiou]/.test(typeof value) ? "an" : "a"} ${typeof value}`;

const REWRITE = `export \`defineStack({ settings })\`. \`pnpm dlx @wwchen/stack-upgrade\` rewrites it.`;

/** Node's link-time refusal of a named import from a package's `/stack` entry: a stack.config.ts from 0.10 imports each package's factory by name, and an entry's factory is its default export. */
const OLD_FACTORY_IMPORT =
  /The requested module '(@wwchen\/stack[\w-]*\/stack)' does not provide an export named '([^']+)'/;

/** The settings `stack.config.ts` gives, by package; empty when the app has no such file. */
async function readSettings(cli: Cli): Promise<Map<string, unknown>> {
  const settings = new Map<string, unknown>();
  if (!existsSync(join(cli.cwd, STACK_CONFIG_FILE))) return settings;
  let config: unknown;
  try {
    config = (await importApp(cli, STACK_CONFIG_FILE)).default;
  } catch (error) {
    const message = messageOf(error);
    const old = OLD_FACTORY_IMPORT.exec(message);
    if (old) {
      throw new CliError(
        `${STACK_CONFIG_FILE}: ${old[2]} is not an export of ${old[1]}: a stack.config.ts from 0.10 imports packages' factories by name and lists packages, which come from package.json: ${REWRITE}`,
      );
    }
    throw new CliError(
      message.startsWith(`${STACK_CONFIG_FILE}:`) ? message : `${STACK_CONFIG_FILE}: ${message}`,
    );
  }
  const given = (config as { settings?: unknown; packages?: unknown } | null | undefined)?.settings;
  if (!Array.isArray(given)) {
    const listsPackages = Array.isArray((config as { packages?: unknown } | null)?.packages);
    throw new CliError(
      listsPackages
        ? `${STACK_CONFIG_FILE}: its default export lists packages, which come from package.json: ${REWRITE}`
        : `${STACK_CONFIG_FILE}: its default export is not a composition: export \`defineStack({ settings })\` as its default.`,
    );
  }
  // Two settings for one package are refused in a config that exports a bare object too: of the two, the later would win.
  defineStack({ settings: given });
  const problems: string[] = [];
  given.forEach((entry: Partial<PackageSettings> | null, index) => {
    if (typeof entry?.package === "string" && entry.package !== "") {
      settings.set(entry.package, entry.settings);
    } else {
      problems.push(
        `${STACK_CONFIG_FILE}: settings[${index}] is not a package's settings: make it with the package's helper, \`{ package, settings }\`.`,
      );
    }
  });
  if (problems.length > 0) throw new CliError([...problems, "Nothing was run."].join("\n"));
  return settings;
}

/** Why `built` is not the package `name` named: undefined when it is. */
function notThePackage(name: string, built: unknown): string | undefined {
  if (typeof built !== "object" || built === null) {
    return `its factory returned ${describeValue(built)}, not a package: return an object named ${name}.`;
  }
  const given = (built as { name?: unknown }).name;
  if (given === name) return undefined;
  return typeof given === "string"
    ? `its factory returned a package named "${given}": name it ${name}, as package.json does.`
    : `its factory returned an object with no name: name it ${name}, as package.json does.`;
}

/**
 * The built-in package, built from the settings `stack.config.ts` gives `@wwchen/stack`, then each stack package the app's package.json lists (`discover` orders them), built by calling its `./stack` entry's default export with the settings `stack.config.ts` gives it, or undefined. Refuses with every problem found, then `Nothing was run.`
 */
export async function loadPackages(cli: Cli): Promise<StackPackage[]> {
  const installed = discover(cli.cwd, STACK_PACKAGE.version);
  const settings = await readSettings(cli);
  const problems = [...settings.keys()]
    .filter((name) => name !== CORE_PACKAGE && !installed.some((p) => p.name === name))
    .map((name) => `${STACK_CONFIG_FILE}: settings for ${name}, which package.json does not list.`);
  const packages: StackPackage[] = [];
  try {
    packages.push(builtinPackage(settings.get(CORE_PACKAGE) as CoreSettings | undefined));
  } catch (error) {
    problems.push(`${CORE_PACKAGE}: ${messageOf(error)}`);
  }
  for (const { name, entry } of installed) {
    try {
      const factory = (await cli.importModule(pathToFileURL(entry).href)).default;
      if (typeof factory !== "function") {
        problems.push(
          `${name}: its ./stack entry's default export is not a function: export the package's factory as the default.`,
        );
        continue;
      }
      const built: unknown = factory(settings.get(name));
      const problem = notThePackage(name, built);
      if (problem) problems.push(`${name}: ${problem}`);
      else packages.push(built as StackPackage);
    } catch (error) {
      problems.push(`${name}: ${messageOf(error)}`);
    }
  }
  if (problems.length > 0) throw new CliError([...problems, "Nothing was run."].join("\n"));
  return packages;
}

/** Each command, sorted, with the packages that give it. */
function commandOwners(packages: readonly StackPackage[]): Map<string, StackPackage[]> {
  const owners = new Map<string, StackPackage[]>();
  for (const pkg of packages) {
    for (const command of Object.keys(pkg.commands ?? {})) {
      owners.set(command, [...(owners.get(command) ?? []), pkg]);
    }
  }
  return new Map([...owners].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

/** Why `command`, which every package of `pkgs` gives, cannot run, and which dependency to remove. */
function clash(command: string, pkgs: StackPackage[]): string {
  const listed = pkgs.filter((p) => p.name !== BUILTIN_PACKAGE).map((p) => p.name);
  if (listed.length < pkgs.length) {
    return `${command} is a command of the stack itself, and ${listed.join(", ")} ${listed.length === 1 ? "gives" : "give"} it too: remove ${listed.length === 1 ? "it" : "them"} from package.json's dependencies; nothing was run.`;
  }
  return `more than one package gives the command ${command}: ${listed.join(", ")}. Remove all but one of them from package.json's dependencies; nothing was run.`;
}

/** Every command but `sync`'s second name, each with the package that gives it. */
function usage(owners: Map<string, StackPackage[]>): string {
  const lines = ["usage: stack <command>"];
  for (const [command, [pkg]] of owners) {
    if (command !== SYNC_SECOND_NAME) lines.push(`  ${command}  (${pkg?.name})`);
  }
  return lines.join("\n");
}

/** Runs `argv`'s command from whichever package gives it, and resolves to its exit code: 2 with the usage for no command or an unknown one. */
export async function runCommand(cli: Cli, argv: string[]): Promise<number> {
  const packages = await loadPackages(cli);
  const owners = commandOwners(packages);
  const clashes = [...owners].filter(([, pkgs]) => pkgs.length > 1);
  if (clashes.length > 0) throw new CliError(clashes.map(([c, pkgs]) => clash(c, pkgs)).join("\n"));
  const [command, ...args] = argv;
  const load = command === undefined ? undefined : owners.get(command)?.[0]?.commands?.[command];
  if (!load) {
    cli.error(usage(owners));
    return 2;
  }
  const ctx: CommandContext = {
    cwd: cli.cwd,
    env: cli.env,
    exec: cli.exec,
    log: cli.log,
    error: cli.error,
    ask: cli.ask,
    importApp: (path) => importApp(cli, path),
    packages,
  };
  return (await load())(ctx, args);
}
