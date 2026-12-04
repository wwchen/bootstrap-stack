import { readFileSync } from "node:fs";
import { userInfo } from "node:os";
import { join } from "node:path";
import type { CommandContext } from "@wwchen/stack";
import { loadEnvFile } from "@wwchen/stack/env";
import pg from "pg";
import { explicitSslMode } from "../ssl.ts";
import { startPgliteServer } from "../testing/pglite.ts";

/** This package's package.json, for the installed version. It sits two levels above both `src/cli/` and `dist/cli/`. */
export const DB_PACKAGE = JSON.parse(
  readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
) as { version: string };

/** A Postgres served on loopback for `stack dev --pglite`. */
export type LocalDatabase = { url: string; stop(): Promise<void> };

/**
 * What the database's commands run with: the context every `stack` command receives, and what they touch outside it, so a test can replace each.
 */
export type DbCli = CommandContext & {
  /** Runs one SQL statement against a database, for emptying the new `seed` branch. */
  sql(url: string, statement: string): Promise<Record<string, unknown>[]>;
  /**
   * Serves PGlite on a free loopback port with its data in `dataDir`, for `stack dev --pglite`. PGlite and pglite-socket are loaded from the app (its devDependencies), never from this package.
   */
  startLocalDatabase(dataDir: string): Promise<LocalDatabase>;
  /** The OS user, for the default `dev/<user>` branch name. */
  username: string;
  /** The Node binary `stack run` starts an app script with. */
  execPath: string;
};

/** The command's context with this package's own `sql`, local database, OS user and Node binary; `overrides` replaces any of them, or of the context's. */
export function dbCli(ctx: CommandContext, overrides: Partial<DbCli> = {}): DbCli {
  const cli: DbCli = {
    ...ctx,
    username: userInfo().username,
    execPath: process.execPath,
    startLocalDatabase: (dataDir) => startPgliteServer({ dataDir, resolveFrom: cli.cwd }),
    sql: async (url, statement) => {
      const client = new pg.Client({ connectionString: explicitSslMode(url) });
      await client.connect();
      try {
        return (await client.query(statement)).rows;
      } finally {
        await client.end();
      }
    },
    ...overrides,
  };
  return cli;
}

/** Loads the app's `.env` (or the file `ENV_FILE` names, the deliberate production opt-in) into `env`; real variables always win. */
export function loadAppEnv(ctx: Pick<CommandContext, "cwd" | "env">): void {
  loadEnvFile(ctx.env.ENV_FILE?.trim() ? undefined : join(ctx.cwd, ".env"), ctx.env);
}
