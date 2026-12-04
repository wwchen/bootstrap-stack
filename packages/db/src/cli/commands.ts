// The database's commands, as `./stack` gives them to the `stack` CLI. It imports only types at load: each command's module, and `pg` with it, loads when that command runs.
import type { Command } from "@wwchen/stack";
import type { DbCli } from "./context.ts";

/** A database command: the context with the database's own pieces, and the arguments, to the exit code. */
type DbCommand = (cli: DbCli, args: string[]) => Promise<number>;

/**
 * Each command's loader, which gives the command the context it runs with plus this package's `sql`, local database, OS user and Node binary. A test passes fakes of any of them as `overrides`.
 */
export function dbCommands(overrides: Partial<DbCli> = {}): Record<string, () => Promise<Command>> {
  const command = (load: () => Promise<DbCommand>) => async (): Promise<Command> => {
    const [run, { dbCli }] = await Promise.all([load(), import("./context.ts")]);
    return (ctx, args) => run(dbCli(ctx, overrides), args);
  };
  return {
    "with-neon": command(async () => (await import("./neon.ts")).withNeon),
    dev: command(async () => (await import("./dev.ts")).dev),
    "dev-setup": command(async () => (await import("./neon.ts")).devSetup),
    run: command(async () => (await import("./run.ts")).runScript),
    neon: command(async () => (await import("./neon.ts")).neonCommand),
    "db:check": command(async () => (await import("./db.ts")).dbCheck),
    "db:generate": command(async () => (await import("./db.ts")).dbGenerate),
    "db:upgrade": command(async () => (await import("./db.ts")).dbUpgrade),
  };
}
