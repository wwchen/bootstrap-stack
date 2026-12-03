import type { Command, StackPackage } from "../stack/contracts.ts";
import type { Cli } from "./context.ts";

/** A built-in command: the full `Cli` and the arguments, to the exit code. */
type Builtin = (cli: Cli, args: string[]) => Promise<number>;

/**
 * The core's own commands, as the package the host always runs first. Each loader imports its command's module when that command runs, and closes over the full `Cli` (its `sql`, `startLocalDatabase` and `username` are the built-in commands' own, not the context's).
 */
export function builtinPackage(cli: Cli): StackPackage {
  const command = (load: () => Promise<Builtin>) => async (): Promise<Command> => {
    const run = await load();
    return (_ctx, args) => run(cli, args);
  };
  return {
    name: "stack",
    commands: {
      "with-neon": command(async () => (await import("./neon.ts")).withNeon),
      dev: command(async () => (await import("./dev.ts")).dev),
      "dev-setup": command(async () => (await import("./neon.ts")).devSetup),
      run: command(async () => (await import("./run.ts")).runScript),
      neon: command(async () => {
        const { neonSeed, resetPreview } = await import("./neon.ts");
        return async (c, [sub, ...rest]) => {
          if (sub === "seed") return neonSeed(c);
          if (sub === "reset-preview") return resetPreview(c, rest);
          c.error("usage: stack neon seed | stack neon reset-preview [--set-vercel]");
          return 2;
        };
      }),
      "vercel-build": command(async () => (await import("./vercel-build.ts")).vercelBuild),
      doctor: command(async () => (await import("./doctor.ts")).doctor),
      "user:create": command(async () => (await import("./user-create.ts")).userCreate),
      "user:role": command(async () => (await import("./user-create.ts")).userRole),
      "sync-blocks": command(async () => (await import("./sync-blocks.ts")).syncBlocksCommand),
      "db:check": command(async () => (await import("./db.ts")).dbCheck),
      "db:generate": command(async () => (await import("./db.ts")).dbGenerate),
      "db:upgrade": command(async () => (await import("./db.ts")).dbUpgrade),
      "migrate-suite": command(async () => (await import("./migrate-suite.ts")).migrateSuite),
    },
  };
}
