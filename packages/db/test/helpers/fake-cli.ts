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
type Project = { id: string; name: string; org_id: string; region_id: string };

/** Neon hosts: a branch's endpoint is `ep-<name>-1`, pooled adds `-pooler`. */
export const hostOf = (branch: string, pooled: boolean): string =>
  `ep-${branch.replace(/\W/g, "-")}-1${pooled ? "-pooler" : ""}.us-east-2.aws.neon.tech`;
export const urlOf = (branch: string, pooled: boolean): string =>
  `postgres://user:s3cret@${hostOf(branch, pooled)}/db`;

/** A fake `exec` that plays the Neon CLI over an in-memory list of projects and one of branches, which every project answers with; other commands just succeed. */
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
    /** The account's organizations; `Mine` alone by default. */
    orgs?: { id: string; name: string }[];
    /** The projects in them, in the first unless `org_id` says otherwise; none by default. */
    projects?: (Partial<Project> & { id: string; name: string })[];
    /** What `neon me` answers; undefined when nobody is signed in. */
    me?: Record<string, unknown>;
    /** Exit code of the child that runs `stack neon seed`; 0 by default. */
    seedCode?: number;
    /** `neon` commands, by their first words, that answer with the end of a connection string. */
    garbled?: string[];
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
  const orgs = opts.orgs ?? [{ id: "org-1", name: "Mine" }];
  const projects: Project[] = (opts.projects ?? []).map((project) => ({
    org_id: orgs[0]?.id ?? "",
    region_id: "aws-us-east-1",
    ...project,
  }));
  /** What the tools wrote on the terminal about themselves: nothing of a `quiet` call. */
  const screen: string[] = [];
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
      if (command === "pnpm" && args.join(" ") === "exec stack neon seed") {
        const code = opts.seedCode ?? 0;
        const parent = branches.find((b) => b.default)?.id;
        if (code === 0) {
          branches.push({ id: `br-${nextId++}`, name: "seed", default: false, parent_id: parent });
        }
        return { stdout: "", code };
      }
      if (command !== "neon") return { stdout: "", code: 0 };
      const [group, verb] = args;
      const failed = (stderr: string) => {
        if (options?.quiet) return { stdout: "", stderr, code: 1 };
        screen.push(stderr);
        return { stdout: "", code: 1 };
      };
      /** As the tool prints it with `--output json`; without that it is a table. */
      const json = (value: unknown) => ({
        stdout: args.join(" ").includes("--output json") ? JSON.stringify(value) : "a table",
        code: 0,
      });
      const given = (option: string) => args[args.indexOf(option) + 1] as string;
      if (opts.garbled?.some((words) => args.join(" ").startsWith(words))) {
        return { stdout: "s3cret@ep-cut-off", code: 0 };
      }
      if (group === "me") return opts.me ? json(opts.me) : failed("ERROR: not signed in");
      if (group === "orgs" && verb === "list") return json(orgs);
      if (group === "projects" && verb === "list") {
        if (!args.includes("--org-id")) return json({ projects, shared_with_you: [] });
        return json(projects.filter((project) => project.org_id === given("--org-id")));
      }
      if (group === "projects" && verb === "get") {
        const project = projects.find(({ id }) => id === args[2]);
        return project ? json(project) : failed("ERROR: project not found");
      }
      if (group === "projects" && verb === "create") {
        const project = {
          id: `proj-new-${projects.length + 1}`,
          name: given("--name"),
          org_id: given("--org-id"),
          region_id: given("--region-id"),
        };
        projects.push(project);
        const secrets = { connection_uris: [{ connection_uri: urlOf(defaultBranch, false) }] };
        return json(args.includes("--no-secrets") ? { project } : { project, ...secrets });
      }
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
        const endpoints = [{ id: `ep-${name}-1`, host: hostOf(name, false) }];
        const connection_uris = [{ connection_uri: urlOf(name, false) }];
        return { stdout: JSON.stringify({ branch, endpoints, connection_uris }), code: 0 };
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
    screen,
    branches,
    projects,
    statements,
    sqlUrls,
    schemas,
    schemasAtMigrate: () => schemasAtMigrate,
    vercelEnv,
  };
}

export const neonCalls = (calls: Call[]): string[][] =>
  calls.filter((c) => c.command === "neon").map((c) => c.args);
