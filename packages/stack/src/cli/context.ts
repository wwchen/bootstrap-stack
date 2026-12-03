import { readFileSync } from "node:fs";
import { userInfo } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import pg from "pg";
import { explicitSslMode } from "../db/ssl.ts";
import { startPgliteServer } from "../db/testing/pglite.ts";
import { loadEnvFile } from "../env/index.ts";

/** The stack's own package.json: the installed version, and the suite packages it depends on. It sits two levels above both `src/cli/` and `dist/cli/`. */
export const STACK_PACKAGE = JSON.parse(
  readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
) as { version: string; dependencies: Record<string, string> };

export type Env = Record<string, string | undefined>;
export type ExecResult = { stdout: string; code: number };
export type ExecOptions = {
  /** The child's environment; defaults to the CLI's own. */
  env?: Env;
  /** Hand the child this terminal (a dev server, a build) instead of capturing its stdout. */
  inherit?: boolean;
  /**
   * Written to the child's stdin, then closed: how a secret reaches another CLI without appearing in its arguments. Pass a value already held in full, never a stream still arriving: a CLI that reads stdin at start-up takes whatever is there, which may be nothing yet.
   */
  input?: string;
};

/** A Postgres served on loopback for `stack dev --pglite`. */
export type LocalDatabase = { url: string; stop(): Promise<void> };

/**
 * Everything the CLI touches outside its own process, so a test can replace it. Only the entry point reads `process.env`: it passes it in as `env`, and nothing below reads it directly. `exec` runs a program with an argument array, never a shell string.
 */
export type CliDeps = {
  env: Env;
  exec(command: string, args: string[], options?: ExecOptions): Promise<ExecResult>;
  cwd: string;
  /** The OS user, for the default `dev/<user>` branch name. */
  username?: string;
  log?(message: string): void;
  error?(message: string): void;
  /** Imports the app's own TypeScript (`src/lib/auth.ts`, `db/seed.ts`) with Node's type stripping. */
  importModule?(specifier: string): Promise<Record<string, unknown>>;
  /** Runs one SQL statement against a database, for emptying the new `seed` branch. */
  sql?(url: string, statement: string): Promise<Record<string, unknown>[]>;
  /** The Node binary `stack run` starts an app script with. */
  execPath?: string;
  /**
   * Serves PGlite on a free loopback port with its data in `dataDir`, for `stack dev --pglite`. PGlite and pglite-socket are loaded from the app (its devDependencies), never from this package.
   */
  startLocalDatabase?(dataDir: string): Promise<LocalDatabase>;
};

export type Cli = Required<CliDeps>;

export function resolveDeps(deps: CliDeps): Cli {
  return {
    log: (message) => console.log(message),
    error: (message) => console.error(message),
    username: userInfo().username,
    execPath: process.execPath,
    startLocalDatabase: (dataDir) => startPgliteServer({ dataDir, resolveFrom: deps.cwd }),
    importModule: (specifier) => import(specifier),
    sql: async (url, statement) => {
      const client = new pg.Client({ connectionString: explicitSslMode(url) });
      await client.connect();
      try {
        return (await client.query(statement)).rows;
      } finally {
        await client.end();
      }
    },
    ...deps,
  };
}

/** Loads the app's `.env` (or the file `ENV_FILE` names) into `env`; real variables always win. */
export function loadAppEnv(cli: Cli): void {
  loadEnvFile(cli.env.ENV_FILE?.trim() ? undefined : join(cli.cwd, ".env"), cli.env);
}

/** Imports a file of the app by path relative to its root. */
export function importApp(cli: Cli, path: string): Promise<Record<string, unknown>> {
  return cli.importModule(pathToFileURL(join(cli.cwd, path)).href);
}

/** A failure the CLI reports as one line and a non-zero exit, with no stack trace. */
export class CliError extends Error {}
