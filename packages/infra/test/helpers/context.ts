import type { CommandContext, Env, ExecOptions, StackPackage } from "@wwchen/stack";

export type Call = { command: string; args: string[]; options?: ExecOptions };

export type Question = { question: string; options?: { hidden?: boolean } };

/** A `CommandContext` whose `exec` records every call and answers with `answer` (exit 0 and no output by default). `typed` is what a person at its terminal types, one line a question, and a question past the last fails the test; without it there is no terminal. */
export function fakeContext(
  opts: {
    cwd?: string;
    env?: Env;
    packages?: StackPackage[];
    answer?(command: string, args: string[]): { stdout: string; code: number } | undefined;
    typed?: string[];
    /** What importing a file of the app gives, by its path; an empty module by default. */
    modules?: Record<string, Record<string, unknown>>;
  } = {},
) {
  const calls: Call[] = [];
  const asked: Question[] = [];
  const typed = opts.typed && [...opts.typed];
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
    ask: async (question, options) => {
      if (!typed) return undefined;
      asked.push({ question, options });
      const line = typed.shift();
      if (line === undefined) throw new Error(`a question no test expects: ${question}`);
      return line;
    },
    importApp: async (path) => opts.modules?.[path] ?? {},
    packages: opts.packages ?? [],
  };
  return { ctx, calls, asked, out, err };
}
