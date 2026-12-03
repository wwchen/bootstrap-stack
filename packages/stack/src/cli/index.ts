#!/usr/bin/env node
import { spawn } from "node:child_process";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { type Cli, type CliDeps, CliError, type ExecOptions, resolveDeps } from "./context.ts";
import { dbCheck, dbGenerate, dbUpgrade } from "./db.ts";
import { dev } from "./dev.ts";
import { doctor } from "./doctor.ts";
import { migrateSuite } from "./migrate-suite.ts";
import { devSetup, neonSeed, resetPreview, withNeon } from "./neon.ts";
import { runScript } from "./run.ts";
import { syncBlocksCommand } from "./sync-blocks.ts";
import { userCreate, userRole } from "./user-create.ts";
import { vercelBuild } from "./vercel-build.ts";

const USAGE = `usage: stack <command>
  with-neon <command> [args]       run a command against your Neon dev branch
  dev [--pglite] [next dev args]    next dev on your dev branch; --pglite: on PGlite in .local-db/, no Neon
  dev-setup                        create your dev branch from seed and migrate it
  run <script> [args]              run an app script with Node, with the app's database and .env
  neon seed                        (re)create the seed branch and load the app's seed data
  neon reset-preview [--set-vercel]  (re)create the shared preview branch from seed;
                                   --set-vercel writes its URLs into Vercel's Preview variables
  vercel-build                     Vercel's build command: migrate, then next build
  doctor                           audit the linked Vercel project's setup (read-only)
  user:create <email> [--admin]    add a user through the app's auth; --preview: on the shared
                                   preview branch (your own email only, to sign in on a preview)
  user:role <email> <admin|user>   change a user's role through the app's auth; --preview as above
  sync-blocks [--check]            refresh the stack-owned blocks in AGENTS.md, CLAUDE.md, .gitignore, .env.example
  db:check                         fail when src/db/schema.ts has changes drizzle/ has no migration for
  db:generate <name> [flags]       drizzle-kit generate, named for what the migration does (snake_case)
  db:upgrade                       generate drizzle/'s migration for the schema's changes, named stack_<version>
  migrate-suite [--expect <version>]  move the app onto the suite's packages (@wwchen/stack-auth, -notify);
                                   --expect: refuse unless the installed stack is that version`;

/** The testable entry: every outside effect arrives through `deps`; the exit code comes back. */
export async function runCli(argv: string[], deps: CliDeps): Promise<number> {
  const cli: Cli = resolveDeps(deps);
  const [command, ...args] = argv;
  try {
    switch (command) {
      case "with-neon":
        return await withNeon(cli, args);
      case "dev":
        return await dev(cli, args);
      case "dev-setup":
        return await devSetup(cli);
      case "run":
        return await runScript(cli, args);
      case "neon":
        if (args[0] === "seed") return await neonSeed(cli);
        if (args[0] === "reset-preview") return await resetPreview(cli, args.slice(1));
        break;
      case "vercel-build":
        return await vercelBuild(cli);
      case "doctor":
        return await doctor(cli);
      case "user:create":
        return await userCreate(cli, args);
      case "user:role":
        return await userRole(cli, args);
      case "sync-blocks":
        return await syncBlocksCommand(cli, args);
      case "db:check":
        return await dbCheck(cli);
      case "db:generate":
        return await dbGenerate(cli, args);
      case "db:upgrade":
        return await dbUpgrade(cli);
      case "migrate-suite":
        return await migrateSuite(cli, args);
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

/**
 * Runs a program with an argument array (never a shell), forwarding signals to an inherited child. `input` is written to the child's stdin whole, then closed.
 */
export function exec(command: string, args: string[], options: ExecOptions = {}) {
  return new Promise<{ stdout: string; code: number }>((resolve, reject) => {
    const stdin = options.input === undefined ? "ignore" : "pipe";
    const child = spawn(command, args, {
      env: options.env as NodeJS.ProcessEnv | undefined,
      stdio: options.inherit ? "inherit" : [stdin, "pipe", "inherit"],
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
  process.exit(await runCli(process.argv.slice(2), { env: process.env, exec, cwd: process.cwd() }));
}
