import type { CommandContext, Env, ExecOptions } from "@wwchen/stack";

type Branch = { id: string; name: string; default: boolean };

/** Neon hosts: a branch's endpoint is `ep-<name>-1`, pooled adds `-pooler`. */
export const hostOf = (branch: string, pooled: boolean): string =>
  `ep-${branch.replace(/\W/g, "-")}-1${pooled ? "-pooler" : ""}.us-east-2.aws.neon.tech`;
const urlOf = (branch: string, pooled: boolean): string =>
  `postgres://user:s3cret@${hostOf(branch, pooled)}/db`;

/**
 * A `stack` command's context whose `exec` plays the Neon CLI over an in-memory branch list (`branches list` and `connection-string`, as `@wwchen/stack-db`'s `databaseEnv` calls them); any other program fails. `env` is the context's own, as the host's is `process.env`.
 */
export function neonContext(
  opts: {
    env?: Env;
    cwd?: string;
    branches?: string[];
    /** The project's default branch, production; Neon names it `main` on a new project. */
    defaultBranch?: string;
    /** Branches whose connection strings the fake answers with production's endpoint. */
    asProduction?: string[];
  } = {},
) {
  const defaultBranch = opts.defaultBranch ?? "production";
  const branches: Branch[] = (opts.branches ?? [defaultBranch]).map((name, i) => ({
    id: `br-${i}`,
    name,
    default: name === defaultBranch,
  }));
  const calls: { command: string; args: string[]; options?: ExecOptions }[] = [];
  const out: string[] = [];
  const err: string[] = [];
  const ctx: CommandContext = {
    cwd: opts.cwd ?? "/app",
    env: { NEON_PROJECT_ID: "proj-1", ...opts.env },
    log: (m) => out.push(m),
    error: (m) => err.push(m),
    ask: async () => undefined,
    importApp: async () => ({}),
    packages: [],
    exec: async (command, args, options) => {
      calls.push({ command, args, options });
      if (command !== "neon") return { stdout: "", code: 1 };
      const [group, verb] = args;
      if (group === "branches" && verb === "list") {
        return { stdout: JSON.stringify(branches), code: 0 };
      }
      if (group === "connection-string") {
        const ref = args[1] as string;
        const name = branches.find((b) => b.id === ref || b.name === ref)?.name ?? ref;
        const pooled = args.includes("--pooled");
        const branch = opts.asProduction?.includes(name) ? defaultBranch : name;
        return { stdout: `${urlOf(branch, pooled)}\n`, code: 0 };
      }
      return { stdout: "", code: 1 };
    },
  };
  return { ctx, calls, out, err };
}
