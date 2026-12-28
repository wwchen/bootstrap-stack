import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { CommandContext, Env, ExecOptions } from "@wwchen/stack";
import { dbCommands } from "../../src/cli/commands.ts";
import type { DbCli } from "../../src/cli/context.ts";

export type Call = { command: string; args: string[]; options?: ExecOptions };

/** What a test hands `run`: the context's pieces, the database's own, and how the app's files are imported (by URL, as the `stack` CLI does). */
export type FakeDeps = Pick<DbCli, "env" | "cwd" | "exec" | "log" | "error" | "username" | "sql"> &
  Partial<Pick<DbCli, "startLocalDatabase" | "execPath">> & {
    importModule?(specifier: string): Promise<Record<string, unknown>>;
  };

/**
 * Runs `argv`'s command from this package's command table as the `stack` CLI does: with a context over `deps`, whose `env` the command reads and writes, and the database's own pieces from `deps`. A throw is reported as its message, exit 1.
 */
export async function run(argv: string[], deps: FakeDeps): Promise<number> {
  const [name = "", ...args] = argv;
  const { username, sql, startLocalDatabase, execPath } = deps;
  const load = dbCommands({
    username,
    sql,
    ...(startLocalDatabase ? { startLocalDatabase } : {}),
    ...(execPath ? { execPath } : {}),
  })[name];
  if (!load) throw new Error(`not a database command: ${name}`);
  const importModule = deps.importModule ?? ((specifier: string) => import(specifier));
  const ctx: CommandContext = {
    cwd: deps.cwd,
    env: deps.env,
    exec: (command, args, options) => deps.exec(command, args, options),
    log: (message) => deps.log(message),
    error: (message) => deps.error(message),
    ask: async () => undefined,
    importApp: (path) => importModule(pathToFileURL(join(deps.cwd, path)).href),
    packages: [],
  };
  try {
    return await (await load())(ctx, args);
  } catch (error) {
    deps.error(error instanceof Error ? error.message : String(error));
    return 1;
  }
}

type Branch = { id: string; name: string; default: boolean; parent_id?: string };

/** Neon hosts: a branch's endpoint is `ep-<name>-1`, pooled adds `-pooler`. */
export const hostOf = (branch: string, pooled: boolean): string =>
  `ep-${branch.replace(/\W/g, "-")}-1${pooled ? "-pooler" : ""}.us-east-2.aws.neon.tech`;
export const urlOf = (branch: string, pooled: boolean): string =>
  `postgres://user:s3cret@${hostOf(branch, pooled)}/db`;

/** A fake `exec` that plays the Neon CLI over an in-memory branch list; other commands just succeed. */
export function fakeCli(
  opts: {
    env?: Env;
    branches?: string[];
    /** Child -> parent branch name, for branches named in `branches`. */
    parents?: Record<string, string>;
    failSchemaOnly?: boolean;
    failCreate?: boolean;
    failSql?: boolean;
    /** Branch names whose `branches delete` the fake refuses. */
    failDelete?: string[];
    failRename?: boolean;
    /** Schema -> tables on every new branch's database; a full copy and a schema-only branch alike. */
    schemas?: Record<string, string[]>;
    /** Branches whose connection strings the fake answers with production's endpoint. */
    asProduction?: string[];
    /** The project's default branch, production; Neon names it `main` on a new project. */
    defaultBranch?: string;
    /** Exit code the fake gives `vercel env add`; 0 by default. */
    vercelEnvAddCode?: number;
    /** What `vercel api …/env` lists for the linked project: variable metadata, no values. */
    vercelEnvs?: unknown[];
  } = {},
) {
  const defaultBranch = opts.defaultBranch ?? "production";
  const branches: Branch[] = (opts.branches ?? [defaultBranch]).map((name, i) => ({
    id: `br-${i}`,
    name,
    default: name === defaultBranch,
  }));
  for (const b of branches) {
    const parent = branches.find((p) => p.name === opts.parents?.[b.name]);
    if (parent) b.parent_id = parent.id;
  }
  let nextId = branches.length;
  const calls: Call[] = [];
  const out: string[] = [];
  const err: string[] = [];
  const statements: string[] = [];
  const sqlUrls: string[] = [];
  // What the new branch's database holds: the fake answers `pg_namespace` from it and applies the `DROP SCHEMA` / `CREATE SCHEMA` it is sent, so a test can see what migrate started from.
  const schemas: Record<string, string[]> = structuredClone(
    opts.schemas ?? {
      pg_catalog: ["pg_class"],
      information_schema: ["tables"],
      pg_toast: [],
      public: ["app_user", "x"],
      drizzle: ["__drizzle_migrations"],
    },
  );
  let schemasAtMigrate: Record<string, string[]> | undefined;
  /** What `vercel env add` received: name -> the value on its stdin. */
  const vercelEnv: Record<string, string | undefined> = {};

  const deps: FakeDeps = {
    env: { NEON_PROJECT_ID: "proj-1", ...opts.env },
    cwd: "/app",
    username: "wc",
    log: (m) => out.push(m),
    error: (m) => err.push(m),
    exec: async (command, args, options) => {
      calls.push({ command, args, options });
      if (args.includes("migrate")) schemasAtMigrate ??= structuredClone(schemas);
      if (command === "vercel" && args[0] === "api") {
        const path = String(args[1]);
        if (/^\/v10\/projects\/[^/]+\/env/.test(path)) {
          const envs = opts.vercelEnvs ?? [];
          return { stdout: JSON.stringify({ envs, pagination: { next: null } }), code: 0 };
        }
        if (/^\/v9\/projects\//.test(path)) {
          return { stdout: JSON.stringify({ name: "app", framework: "nextjs" }), code: 0 };
        }
        return { stdout: "", code: 1 };
      }
      if (command === "vercel" && args[0] === "env" && args[1] === "add") {
        const code = opts.vercelEnvAddCode ?? 0;
        if (code === 0) vercelEnv[args[2] as string] = options?.input;
        return { stdout: "", code };
      }
      if (command !== "neon") return { stdout: "", code: 0 };
      const [group, verb] = args;
      if (group === "branches" && verb === "list") {
        return { stdout: JSON.stringify(branches), code: 0 };
      }
      if (group === "branches" && verb === "create") {
        if (opts.failCreate) return { stdout: "", code: 1 };
        if (opts.failSchemaOnly && args.includes("--schema-only")) return { stdout: "", code: 1 };
        const name = args[args.indexOf("--name") + 1] as string;
        const parent = branches.find((b) => b.name === args[args.indexOf("--parent") + 1]);
        const branch = { id: `br-${nextId++}`, name, default: false, parent_id: parent?.id };
        branches.push(branch);
        return { stdout: JSON.stringify({ branch }), code: 0 };
      }
      if (group === "branches" && verb === "delete") {
        const i = branches.findIndex((b) => b.name === args[2] || b.id === args[2]);
        if (opts.failDelete?.includes(branches[i]?.name ?? "")) return { stdout: "", code: 1 };
        // Neon: "You cannot delete a branch that has child branches."
        if (i >= 0 && branches.some((b) => b.parent_id === branches[i]?.id)) {
          return { stdout: "", code: 1 };
        }
        if (i >= 0) branches.splice(i, 1);
        return { stdout: "", code: 0 };
      }
      if (group === "branches" && verb === "rename") {
        if (opts.failRename) return { stdout: "", code: 1 };
        const branch = branches.find((b) => b.name === args[2] || b.id === args[2]);
        if (!branch) return { stdout: "", code: 1 };
        branch.name = args[3] as string;
        return { stdout: "", code: 0 };
      }
      if (group === "connection-string") {
        const ref = args[1] as string;
        const name = branches.find((b) => b.id === ref || b.name === ref)?.name ?? ref;
        if (opts.asProduction?.includes(name)) {
          return { stdout: `${urlOf(defaultBranch, args.includes("--pooled"))}\n`, code: 0 };
        }
        return { stdout: `${urlOf(name, args.includes("--pooled"))}\n`, code: 0 };
      }
      return { stdout: "", code: 1 };
    },
    sql: async (url, statement) => {
      if (opts.failSql) throw new Error("connection refused");
      statements.push(statement);
      sqlUrls.push(url);
      if (statement.startsWith("SELECT nspname")) {
        return Object.keys(schemas).map((nspname) => ({ nspname }));
      }
      // The relations in the schemas the empty keeps (`auth`, `pgrst`): every table listed is one.
      if (statement.includes("FROM pg_class")) {
        return ["auth", "pgrst"].flatMap((nspname) =>
          (schemas[nspname] ?? []).map((relname) => ({ nspname, relname })),
        );
      }
      if (statement.startsWith("DROP SCHEMA")) {
        for (const [, name] of statement.matchAll(/"((?:[^"]|"")+)"/g)) {
          delete schemas[(name as string).replaceAll('""', '"')];
        }
      }
      const created = /^CREATE SCHEMA "?(\w+)"?/.exec(statement)?.[1];
      if (created) schemas[created] = [];
      return [];
    },
  };
  return {
    deps,
    calls,
    out,
    err,
    branches,
    statements,
    sqlUrls,
    schemas,
    schemasAtMigrate: () => schemasAtMigrate,
    vercelEnv,
  };
}

export const neonCalls = (calls: Call[]): string[][] =>
  calls.filter((c) => c.command === "neon").map((c) => c.args);
