#!/usr/bin/env node
import { spawn } from "node:child_process";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { terminalAsk } from "./ask.ts";
import {
  type Cli,
  type CliDeps,
  type ExecOptions,
  type ExecResult,
  resolveDeps,
} from "./context.ts";
import { runCommand } from "./host.ts";

/** What a driver repeats of the connection string it was given, which can hold a password, and all that follows it. Neon's quotes one that is no URL after these words. */
const CONNECTION_STRING = /(?:\bconnection string:|\S*\bpostgres(?:ql)?:\/\/).*/i;

/** Why `error` came about, on one line: what its cause says, or the cause's code when it says nothing, as for a refused connection to localhost. Undefined when it has neither, or the error's own message has it. */
function reasonOf(error: Error): string | undefined {
  const { message, code } = (error.cause ?? {}) as { message?: unknown; code?: unknown };
  const [line = ""] = String(message || code || "")
    .trim()
    .split("\n");
  return error.message.includes(line) ? undefined : line.replace(CONNECTION_STRING, "…");
}

/** The testable entry: every outside effect arrives through `deps`; the exit code comes back. */
export async function runCli(argv: string[], deps: CliDeps): Promise<number> {
  const cli: Cli = resolveDeps(deps);
  try {
    return await runCommand(cli, argv);
  } catch (error) {
    cli.error(error instanceof Error ? error.message : String(error));
    const reason = error instanceof Error ? reasonOf(error) : undefined;
    if (reason) cli.error(`Reason: ${reason}`);
    return 1;
  }
}

/**
 * Runs a program with an argument array (never a shell), forwarding signals to an inherited child. `input` is written to the child's stdin whole, then closed.
 */
export function exec(command: string, args: string[], options: ExecOptions = {}) {
  return new Promise<ExecResult>((resolve, reject) => {
    const stdin = options.input === undefined ? "ignore" : "pipe";
    const child = spawn(command, args, {
      env: options.env as NodeJS.ProcessEnv | undefined,
      stdio: options.inherit ? "inherit" : [stdin, "pipe", options.quiet ? "pipe" : "inherit"],
    });
    if (options.input !== undefined && child.stdin) {
      // A child that exits without reading reports EPIPE here; its exit code says what happened.
      child.stdin.on("error", () => {});
      child.stdin.end(options.input);
    }
    let stdout = "";
    child.stdout?.on("data", (chunk) => {
      stdout += chunk;
    });
    let stderr = "";
    child.stderr?.on("data", (chunk) => {
      stderr += chunk;
    });
    const forward = (signal: NodeJS.Signals) => () => child.kill(signal);
    const handlers = (["SIGINT", "SIGTERM"] as const).map((s) => [s, forward(s)] as const);
    if (options.inherit) for (const [s, h] of handlers) process.on(s, h);
    child.on("error", reject);
    child.on("close", (code, signal) => {
      for (const [s, h] of handlers) process.off(s, h);
      const result = { stdout, code: code ?? (signal ? 1 : 0) };
      resolve(child.stderr ? { ...result, stderr } : result);
    });
  });
}

/**
 * Whether Node is running this file as its program, through any symlink (node_modules/.bin). Not `import.meta.main`: that needs Node 24.2, and the package accepts any 24.x.
 */
function isEntryPoint(): boolean {
  const program = process.argv[1];
  if (!program) return false;
  try {
    return realpathSync(program) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
}

// The one place besides src/env/ that reads process.env.
if (isEntryPoint()) {
  const ask = terminalAsk({ input: process.stdin, output: process.stdout });
  process.exit(
    await runCli(process.argv.slice(2), { env: process.env, exec, cwd: process.cwd(), ask }),
  );
}
