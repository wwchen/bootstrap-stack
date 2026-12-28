import { readFileSync, writeFileSync } from "node:fs";
import { userInfo } from "node:os";
import { join } from "node:path";
import type { CommandContext } from "@wwchen/stack";
import { loadEnvFile } from "@wwchen/stack/env";
import { nonEmptyString, readJsonFile } from "@wwchen/stack/vercel";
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
  /**
   * The Neon project every `neon` call names: `.neon`'s `projectId`, else NEON_PROJECT_ID; throws when neither names one. Answered once a command, so the line saying the two differ is printed once.
   */
  neonProject(): string;
  /** Refuses when `.neon` and NEON_PROJECT_ID name different projects: what a command that deletes branches calls before anything else. A `neonProject` given as an override has already chosen, so there is nothing to refuse. */
  assertOneNeonProject(): void;
};

/** The project `neon link` wrote in the folder's `.neon`; undefined when there is no file or it names no project. */
export function linkedNeonProject(cwd: string): { projectId: string; orgId?: string } | undefined {
  const link = readJsonFile(join(cwd, ".neon"));
  const projectId = nonEmptyString(link?.projectId);
  if (!projectId) return undefined;
  const orgId = nonEmptyString(link?.orgId);
  return orgId ? { projectId, orgId } : { projectId };
}

/** Links the folder to a project in `.neon`, whatever else is kept there but a branch: Neon's own tool would take a pinned one for every command that names none. */
export function writeNeonLink(cwd: string, link: { projectId: string; orgId?: string }): void {
  const path = join(cwd, ".neon");
  const { branch: _branch, branchId: _branchId, ...kept } = readJsonFile(path) ?? {};
  writeFileSync(path, `${JSON.stringify({ ...kept, ...link }, null, 2)}\n`);
}

/** The two places that name the Neon project. */
function neonProjectSources({ cwd, env }: Pick<CommandContext, "cwd" | "env">) {
  return {
    linked: linkedNeonProject(cwd)?.projectId,
    variable: env.NEON_PROJECT_ID?.trim() || undefined,
  };
}

function resolveNeonProject(ctx: Pick<CommandContext, "cwd" | "env" | "error">): string {
  const { linked, variable } = neonProjectSources(ctx);
  if (linked && variable && linked !== variable) {
    ctx.error(`[neon] ${linked}, from .neon; NEON_PROJECT_ID names another project`);
  }
  const id = linked ?? variable;
  if (!id) {
    throw new Error(
      'This folder names no Neon project: write .neon with {"projectId": "<id>"}, or set NEON_PROJECT_ID. The id is in the Neon console, under Project settings.',
    );
  }
  return id;
}

/** The command's context with this package's own `sql`, local database, OS user, Node binary and Neon project; `overrides` replaces any of them, or of the context's. */
export function dbCli(ctx: CommandContext, overrides: Partial<DbCli> = {}): DbCli {
  let neonProject: string | undefined;
  const cli: DbCli = {
    ...ctx,
    username: userInfo().username,
    execPath: process.execPath,
    neonProject: () => {
      neonProject ??= resolveNeonProject(cli);
      return neonProject;
    },
    assertOneNeonProject: () => {
      if (overrides.neonProject) return;
      const { linked, variable } = neonProjectSources(cli);
      if (linked && variable && linked !== variable) {
        throw new Error(
          `.neon names ${linked} and NEON_PROJECT_ID names ${variable}. This deletes branches, so it will not guess: unset NEON_PROJECT_ID, or remove .neon.`,
        );
      }
    },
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
