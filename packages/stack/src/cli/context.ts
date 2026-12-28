import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { CommandContext, Env, ExecOptions, ExecResult } from "../stack/contracts.ts";

/** The stack's own package.json, for the installed version. It sits two levels above both `src/cli/` and `dist/cli/`. */
export const STACK_PACKAGE = JSON.parse(
  readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
) as { version: string };

export type { Env, ExecOptions, ExecResult };

/**
 * Everything the CLI touches outside its own process, so a test can replace it. Only the entry point reads `process.env`: it passes it in as `env`, and nothing below reads it directly. `exec` runs a program with an argument array, never a shell string.
 */
export type CliDeps = {
  env: Env;
  exec(command: string, args: string[], options?: ExecOptions): Promise<ExecResult>;
  cwd: string;
  log?(message: string): void;
  error?(message: string): void;
  /** Asks at the terminal; by default there is none, and it answers undefined. */
  ask?: CommandContext["ask"];
  /** Imports the app's own TypeScript (`stack.config.ts`, a package's `./stack` entry) with Node's type stripping. */
  importModule?(specifier: string): Promise<Record<string, unknown>>;
};

export type Cli = Required<CliDeps>;

export function resolveDeps(deps: CliDeps): Cli {
  return {
    log: (message) => console.log(message),
    error: (message) => console.error(message),
    ask: async () => undefined,
    importModule: (specifier) => import(specifier),
    ...deps,
  };
}

/** Imports a file of the app by path relative to its root. */
export function importApp(cli: Cli, path: string): Promise<Record<string, unknown>> {
  return cli.importModule(pathToFileURL(join(cli.cwd, path)).href);
}

/** A failure the CLI reports as one line and a non-zero exit, with no stack trace. */
export class CliError extends Error {}
