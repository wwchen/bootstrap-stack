// The `stack` CLI host: it composes the built-in package with the packages the app's `stack.config.ts` lists, refuses a command two packages claim, says what the app does not compose, and runs the one command asked for.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { type CommandContext, STACK_CONFIG_FILE, type StackPackage } from "../stack/contracts.ts";
import { readJsonFile } from "../vercel/index.ts";
import { builtinPackage } from "./builtin.ts";
import { type Cli, CliError, importApp } from "./context.ts";

/** The `exports` entry that makes a dependency a stack package: its `stack.config.ts` entry. */
const STACK_ENTRY = "./stack";

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** What every command says first when the app has no `stack.config.ts`. */
const NO_CONFIG = `${STACK_CONFIG_FILE} is missing: the app composes no packages, so only the stack's built-in commands run and \`stack sync-blocks\` writes only the stack's own blocks.`;

/**
 * The built-in package, then the packages `stack.config.ts` composes, in its order. Only the built-in one when the app has no `stack.config.ts`, which it says in one line on stderr; with one, a line on stderr for each stack package the app depends on and does not compose. Neither line changes what runs or its exit code, and stdout stays the command's own.
 */
export async function loadPackages(cli: Cli): Promise<StackPackage[]> {
  const builtin = builtinPackage(cli);
  if (!existsSync(join(cli.cwd, STACK_CONFIG_FILE))) {
    cli.error(NO_CONFIG);
    return [builtin];
  }
  let config: unknown;
  try {
    config = (await importApp(cli, STACK_CONFIG_FILE)).default;
  } catch (error) {
    const message = messageOf(error);
    throw new CliError(
      message.startsWith(`${STACK_CONFIG_FILE}:`) ? message : `${STACK_CONFIG_FILE}: ${message}`,
    );
  }
  const packages = (config as { packages?: unknown } | undefined)?.packages;
  if (!Array.isArray(packages)) {
    throw new CliError(
      `${STACK_CONFIG_FILE}: its default export is not a composition. Export \`defineStack({ packages: [...] })\` as its default.`,
    );
  }
  const problems = packages.flatMap((entry, index) => {
    const problem = notAPackage(entry);
    return problem ? [`${STACK_CONFIG_FILE}: packages[${index}] ${problem}`] : [];
  });
  if (problems.length > 0) throw new CliError([...problems, "Nothing was run."].join("\n"));
  const composed = [builtin, ...(packages as StackPackage[])];
  for (const name of uncomposed(cli.cwd, composed)) {
    cli.error(
      `${name} is installed but ${STACK_CONFIG_FILE} does not compose it: add its \`/stack\` entry to \`packages\`, or remove the dependency.`,
    );
  }
  return composed;
}

/**
 * Why a `packages` entry is not a package, or undefined when it is one: a non-null object, not a function, with a non-empty string `name`. A package's factory listed without its call (`infra` for `infra()`) has a string `name` too; composed as is it would give no commands and no blocks, and `sync-blocks` would remove its blocks.
 */
function notAPackage(entry: unknown): string | undefined {
  if (typeof entry === "function") {
    const name = entry.name || "the factory";
    return `is a function, not a package; call it: \`${name}(${entry.length > 0 ? "…" : ""})\``;
  }
  if (entry === null) return "is null, not a package";
  if (typeof entry !== "object") return `is a ${typeof entry}, not a package`;
  const { name } = entry as { name?: unknown };
  if (typeof name !== "string" || name === "") {
    return "has no name: a package is an object with a non-empty string `name`";
  }
  return undefined;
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

function usage(owners: Map<string, StackPackage[]>): string {
  const lines = ["usage: stack <command>"];
  for (const [command, [pkg]] of owners) lines.push(`  ${command}  (${pkg?.name})`);
  return lines.join("\n");
}

/** A JSON file's object, or undefined when it is missing or does not parse: a broken install is pnpm's and the typecheck's to report, not the host's. */
function manifest(path: string): Record<string, unknown> | undefined {
  try {
    return readJsonFile(path);
  } catch {
    return undefined;
  }
}

/**
 * The app's dependencies (`dependencies` and `devDependencies` in its package.json) that are stack packages, by the `./stack` entry in their installed package.json's `exports`, and that no composed package is named for: each would otherwise do nothing, with no word. Only the listed dependencies are read, none of theirs.
 */
function uncomposed(cwd: string, packages: readonly StackPackage[]): string[] {
  const app = manifest(join(cwd, "package.json"));
  const names = new Set(
    [app?.dependencies, app?.devDependencies].flatMap((deps) =>
      typeof deps === "object" && deps !== null ? Object.keys(deps) : [],
    ),
  );
  const composed = new Set(packages.map((p) => p.name));
  return [...names].filter((name) => {
    if (composed.has(name)) return false;
    const exports = manifest(join(cwd, "node_modules", name, "package.json"))?.exports;
    return typeof exports === "object" && exports !== null && STACK_ENTRY in exports;
  });
}

/** Runs `argv`'s command from whichever package gives it, and resolves to its exit code: 2 with the usage for no command or an unknown one. */
export async function runCommand(cli: Cli, argv: string[]): Promise<number> {
  const packages = await loadPackages(cli);
  const owners = commandOwners(packages);
  const clashes = [...owners].filter(([, pkgs]) => pkgs.length > 1);
  if (clashes.length > 0) {
    throw new CliError(
      clashes
        .map(
          ([command, pkgs]) =>
            `${STACK_CONFIG_FILE}: more than one package gives the command ${command}: ${pkgs.map((p) => p.name).join(", ")}. Compose only one of them; nothing was run.`,
        )
        .join("\n"),
    );
  }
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
    importApp: (path) => importApp(cli, path),
    packages,
  };
  return (await load())(ctx, args);
}
