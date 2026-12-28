import type { CommandContext, Env, ExecOptions, StackPackage } from "@wwchen/stack";

export type Call = { command: string; args: string[]; options?: ExecOptions };

/** A `CommandContext` whose `exec` records every call and answers with `answer` (exit 0 and no output by default). */
export function fakeContext(
  opts: {
    cwd?: string;
    env?: Env;
    packages?: StackPackage[];
    answer?(command: string, args: string[]): { stdout: string; code: number } | undefined;
  } = {},
) {
  const calls: Call[] = [];
  const out: string[] = [];
  const err: string[] = [];
  const ctx: CommandContext = {
    cwd: opts.cwd ?? "/app",
    env: opts.env ?? {},
    exec: async (command, args, options) => {
      calls.push({ command, args, options });
      return opts.answer?.(command, args) ?? { stdout: "", code: 0 };
    },
    log: (m) => out.push(m),
    error: (m) => err.push(m),
    ask: async () => undefined,
    importApp: async () => ({}),
    packages: opts.packages ?? [],
  };
  return { ctx, calls, out, err };
}
