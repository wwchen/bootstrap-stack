// The `stack` CLI host: it composes the built-in package with the packages the app's `stack.config.ts` lists, refuses a command two packages claim, and runs the one command asked for.
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { CommandContext, StackPackage } from "../stack/contracts.ts";
import { builtinPackage } from "./builtin.ts";
import { type Cli, CliError, importApp } from "./context.ts";

const CONFIG = "stack.config.ts";

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** The built-in package, then the packages `stack.config.ts` composes, in its order. Only the built-in one when the app has no `stack.config.ts`. */
export async function loadPackages(cli: Cli): Promise<StackPackage[]> {
  const builtin = builtinPackage(cli);
  if (!existsSync(join(cli.cwd, CONFIG))) return [builtin];
  let config: unknown;
  try {
    config = (await importApp(cli, CONFIG)).default;
  } catch (error) {
    const message = messageOf(error);
    throw new CliError(message.startsWith(`${CONFIG}:`) ? message : `${CONFIG}: ${message}`);
  }
  const packages = (config as { packages?: unknown } | undefined)?.packages;
  if (!Array.isArray(packages)) {
    throw new CliError(
      `${CONFIG}: its default export is not a composition. Export \`defineStack({ packages: [...] })\` as its default.`,
    );
  }
  return [builtin, ...(packages as StackPackage[])];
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

function usage(owners: Map<string, StackPackage[]>, composed: boolean): string {
  const lines = ["usage: stack <command>"];
  for (const [command, [pkg]] of owners) lines.push(`  ${command}  (${pkg?.name})`);
  if (!composed) lines.push("The app composes no packages: list them in stack.config.ts.");
  return lines.join("\n");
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
            `${CONFIG}: more than one package gives the command ${command}: ${pkgs.map((p) => p.name).join(", ")}. Compose only one of them; nothing was run.`,
        )
        .join("\n"),
    );
  }
  const [command, ...args] = argv;
  const load = command === undefined ? undefined : owners.get(command)?.[0]?.commands?.[command];
  if (!load) {
    cli.error(usage(owners, packages.length > 1));
    return 2;
  }
  const ctx: CommandContext = {
    cwd: cli.cwd,
    env: cli.env,
    exec: cli.exec,
    log: cli.log,
    error: cli.error,
    packages,
  };
  return (await load())(ctx, args);
}
