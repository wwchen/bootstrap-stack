import type { Command, DoctorCheck, StackPackage } from "../stack/contracts.ts";
import type { Cli } from "./context.ts";

/** A built-in command: the full `Cli` and the arguments, to the exit code. */
type Builtin = (cli: Cli, args: string[]) => Promise<number>;

/** A block file shipped in the package's `blocks/`, beside `src/` and `dist/`, so one relative path serves both and an installed package. */
const block = (name: string) => new URL(`../../blocks/${name}`, import.meta.url);

/** The database's and the core's variables, checked by `stack doctor`; named, so a failure names it. */
const databaseChecks: DoctorCheck = async (facts) =>
  (await import("../db/doctor.ts")).databaseChecks(facts);

/**
 * The core's own commands, build step, doctor checks and blocks, as the package the host always runs first. Each loader imports its command's module when that command runs. A command that needs the full `Cli` closes over it (its `sql`, `startLocalDatabase` and `username` are the built-in commands' own, not the context's); `sync-blocks` takes the context, whose `packages` it writes the blocks of.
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
      "sync-blocks": async () => (await import("./sync-blocks.ts")).syncBlocksCommand,
      "db:check": command(async () => (await import("./db.ts")).dbCheck),
      "db:generate": command(async () => (await import("./db.ts")).dbGenerate),
      "db:upgrade": command(async () => (await import("./db.ts")).dbUpgrade),
    },
    // A composed hosting package's `stack vercel-build` and `stack doctor` run these; each loads the database's module only when it runs.
    buildSteps: [
      {
        name: "migrate",
        run: async (ctx) => (await import("../db/doctor.ts")).migrateStep.run(ctx),
      },
    ],
    doctorChecks: [databaseChecks],
    blocks: [
      { file: "AGENTS.md", source: block("AGENTS.md") },
      { file: "CLAUDE.md", source: block("CLAUDE.md") },
      { file: ".gitignore", source: block("gitignore") },
      { file: ".env.example", source: block("env.example") },
    ],
  };
}
