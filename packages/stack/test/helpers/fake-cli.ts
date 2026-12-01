import type { CliDeps, Env, ExecOptions } from "../../src/cli/context.ts";

export type Call = { command: string; args: string[]; options?: ExecOptions };

type Branch = { id: string; name: string; default: boolean };

/** Neon hosts: a branch's endpoint is `ep-<name>-1`, pooled adds `-pooler`. */
export const hostOf = (branch: string, pooled: boolean): string =>
  `ep-${branch.replace(/\W/g, "-")}-1${pooled ? "-pooler" : ""}.us-east-2.aws.neon.tech`;
export const urlOf = (branch: string, pooled: boolean): string =>
  `postgres://user:s3cret@${hostOf(branch, pooled)}/db`;

/** A fake `exec` that plays the Neon CLI over an in-memory branch list; other commands just succeed. */
export function fakeCli(
  opts: { env?: Env; branches?: string[]; failSchemaOnly?: boolean; failCreate?: boolean } = {},
) {
  const branches: Branch[] = (opts.branches ?? ["production"]).map((name, i) => ({
    id: `br-${i}`,
    name,
    default: name === "production",
  }));
  const calls: Call[] = [];
  const out: string[] = [];
  const err: string[] = [];
  const statements: string[] = [];

  const deps: CliDeps = {
    env: { NEON_PROJECT_ID: "proj-1", ...opts.env },
    cwd: "/app",
    username: "wc",
    log: (m) => out.push(m),
    error: (m) => err.push(m),
    exec: async (command, args, options) => {
      calls.push({ command, args, options });
      if (command !== "neon") return { stdout: "", code: 0 };
      const [group, verb] = args;
      if (group === "branches" && verb === "list") {
        return { stdout: JSON.stringify(branches), code: 0 };
      }
      if (group === "branches" && verb === "create") {
        if (opts.failCreate) return { stdout: "", code: 1 };
        if (opts.failSchemaOnly && args.includes("--schema-only")) return { stdout: "", code: 1 };
        const name = args[args.indexOf("--name") + 1] as string;
        const branch = { id: `br-${branches.length}`, name, default: false };
        branches.push(branch);
        return { stdout: JSON.stringify({ branch }), code: 0 };
      }
      if (group === "branches" && verb === "delete") {
        const i = branches.findIndex((b) => b.name === args[2] || b.id === args[2]);
        if (i >= 0) branches.splice(i, 1);
        return { stdout: "", code: 0 };
      }
      if (group === "connection-string") {
        const ref = args[1] as string;
        const name = branches.find((b) => b.id === ref || b.name === ref)?.name ?? ref;
        return { stdout: `${urlOf(name, args.includes("--pooled"))}\n`, code: 0 };
      }
      return { stdout: "", code: 1 };
    },
    sql: async (_url, statement) => {
      statements.push(statement);
      return statement.startsWith("SELECT") ? [{ tablename: "app_user" }, { tablename: "x" }] : [];
    },
  };
  return { deps, calls, out, err, branches, statements };
}

export const neonCalls = (calls: Call[]): string[][] =>
  calls.filter((c) => c.command === "neon").map((c) => c.args);
