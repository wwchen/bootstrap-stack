#!/usr/bin/env node
import { spawn } from "node:child_process";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { type Cli, type CliDeps, CliError, type ExecOptions, resolveDeps } from "./context.ts";
import { devSetup, neonSeed, resetPreview, withNeon } from "./neon.ts";
import { syncBlocksCommand } from "./sync-blocks.ts";
import { userCreate } from "./user-create.ts";
import { vercelBuild } from "./vercel-build.ts";

const USAGE = `usage: stack <command>
  with-neon <command> [args]   run a command against your Neon dev branch
  dev-setup                    create your dev branch from seed and migrate it
  neon seed                    (re)create the seed branch and load the app's seed data
  neon reset-preview           (re)create the shared preview branch from seed
  vercel-build                 Vercel's build command: migrate, then next build
  user:create <email> [--admin]  add a user through the app's auth
  sync-blocks [--check]        refresh the stack-owned blocks in AGENTS.md, CLAUDE.md, .gitignore, .env.example`;

/** The testable entry: every outside effect arrives through `deps`; the exit code comes back. */
export async function runCli(argv: string[], deps: CliDeps): Promise<number> {
  const cli: Cli = resolveDeps(deps);
  const [command, ...args] = argv;
  try {
    switch (command) {
      case "with-neon":
        return await withNeon(cli, args);
      case "dev-setup":
        return await devSetup(cli);
      case "neon":
        if (args[0] === "seed") return await neonSeed(cli);
        if (args[0] === "reset-preview") return await resetPreview(cli);
        break;
      case "vercel-build":
        return await vercelBuild(cli);
      case "user:create":
        return await userCreate(cli, args);
      case "sync-blocks":
        return await syncBlocksCommand(cli, args);
    }
  } catch (error) {
    cli.error(
      error instanceof CliError
        ? error.message
        : error instanceof Error
          ? error.message
          : String(error),
    );
    return 1;
  }
  cli.error(USAGE);
  return 2;
}

/** Runs a program with an argument array (never a shell), forwarding signals to an inherited child. */
function exec(command: string, args: string[], options: ExecOptions = {}) {
  return new Promise<{ stdout: string; code: number }>((resolve, reject) => {
    const child = spawn(command, args, {
      env: options.env as NodeJS.ProcessEnv | undefined,
      stdio: options.inherit ? "inherit" : ["ignore", "pipe", "inherit"],
    });
    let stdout = "";
    child.stdout?.on("data", (chunk) => {
      stdout += chunk;
    });
    const forward = (signal: NodeJS.Signals) => () => child.kill(signal);
    const handlers = (["SIGINT", "SIGTERM"] as const).map((s) => [s, forward(s)] as const);
    if (options.inherit) for (const [s, h] of handlers) process.on(s, h);
    child.on("error", reject);
    child.on("close", (code, signal) => {
      for (const [s, h] of handlers) process.off(s, h);
      resolve({ stdout, code: code ?? (signal ? 1 : 0) });
    });
  });
}

/**
 * Whether Node is running this file as its program, through any symlink (node_modules/.bin).
 * Not `import.meta.main`: that needs Node 24.2, and the package accepts any 24.x.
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
  process.exit(await runCli(process.argv.slice(2), { env: process.env, exec, cwd: process.cwd() }));
}
