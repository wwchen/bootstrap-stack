// The database's `./stack` entry, which the `stack` CLI loads for an app whose package.json lists `@wwchen/stack-db`. Every `stack` command loads this module, so at load it imports nothing but its command table and the core's types: each command's module, the migrate step and the doctor's checks load only when they run.
import type { DoctorCheck, StackFactory, StackPackage } from "@wwchen/stack";
import { dbCommands } from "./cli/commands.ts";

/** The database's variables and the Neon integration, checked by `stack doctor`; named, so a failure names it. */
const databaseChecks: DoctorCheck = async (facts) =>
  (await import("./doctor.ts")).databaseChecks(facts);

/**
 * The database's package, which takes no settings: the Neon branch commands (`with-neon`, `dev`, `dev-setup`, `run`, `neon`) and the migration commands (`db:check`, `db:generate`, `db:upgrade`); the migrate step `stack vercel-build` runs before `next build`; its `stack doctor` checks; and `stack check`'s check that every schema change has its migration.
 */
function db() {
  return {
    name: "@wwchen/stack-db",
    commands: dbCommands(),
    buildSteps: [
      {
        name: "migrate",
        run: async (ctx) => (await import("./doctor.ts")).migrateStep.run(ctx),
      },
    ],
    doctorChecks: [databaseChecks],
    checks: [
      {
        name: "db:check",
        run: async (ctx) => (await import("./cli/db.ts")).checkMigrations(ctx),
      },
    ],
  } satisfies StackPackage;
}

export default db satisfies StackFactory;
