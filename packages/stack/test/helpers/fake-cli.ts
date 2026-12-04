import type { CliDeps, ExecOptions } from "../../src/cli/context.ts";

export type Call = { command: string; args: string[]; options?: ExecOptions };

/** The `stack` CLI's dependencies with every outside effect recorded: `exec` succeeds with no output, and `log` and `error` collect their lines. */
export function fakeCli() {
  const calls: Call[] = [];
  const out: string[] = [];
  const err: string[] = [];
  const deps: CliDeps = {
    env: {},
    cwd: "/app",
    log: (m) => out.push(m),
    error: (m) => err.push(m),
    exec: async (command, args, options) => {
      calls.push({ command, args, options });
      return { stdout: "", code: 0 };
    },
  };
  return { deps, calls, out, err };
}
