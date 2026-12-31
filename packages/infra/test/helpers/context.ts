import type { CommandContext, Env, ExecOptions, ExecResult, StackPackage } from "@wwchen/stack";

export type Call = { command: string; args: string[]; options?: ExecOptions };

export type Question = { question: string; options?: { hidden?: boolean } };

/** An `ask` that records each question. `typed` is what a person at the terminal types, one line a question, and a question past the last is refused; without it there is no terminal. */
export function fakeTerminal(typed?: string[]) {
  const asked: Question[] = [];
  const lines = typed && [...typed];
  const ask: CommandContext["ask"] = async (question, options) => {
    if (!lines) return undefined;
    asked.push({ question, options });
    const line = lines.shift();
    if (line === undefined) throw new Error(`a question no test expects: ${question}`);
    return line;
  };
  return { ask, asked };
}

/** A `CommandContext` whose `exec` records every call and answers with `answer`, then `on`'s, then exit 0 and no output. `typed` is what a person at its terminal types (`fakeTerminal`); with `on` its `ask` is the terminal. */
export function fakeContext(
  opts: {
    cwd?: string;
    env?: Env;
    packages?: StackPackage[];
    answer?(command: string, args: string[], options?: ExecOptions): ExecResult | undefined;
    typed?: string[];
    /** The services behind it, `services()`. */
    on?: Pick<CommandContext, "exec" | "ask">;
    /** What importing a file of the app gives, by its path; an empty module by default. */
    modules?: Record<string, Record<string, unknown>>;
  } = {},
) {
  const calls: Call[] = [];
  const { ask, asked } = fakeTerminal(opts.typed);
  const out: string[] = [];
  const err: string[] = [];
  const ctx: CommandContext = {
    cwd: opts.cwd ?? "/app",
    env: opts.env ?? {},
    exec: async (command, args, options) => {
      calls.push({ command, args, options });
      const answer = opts.answer?.(command, args, options) ?? opts.on?.exec(command, args, options);
      return answer ?? { stdout: "", code: 0 };
    },
    log: (m) => out.push(m),
    error: (m) => err.push(m),
    ask: opts.on?.ask ?? ask,
    importApp: async (path) => opts.modules?.[path] ?? {},
    packages: opts.packages ?? [],
  };
  return { ctx, calls, asked, out, err };
}
