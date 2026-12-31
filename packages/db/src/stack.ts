// The database's `./stack` entry, which the `stack` CLI loads for an app whose package.json lists `@wwchen/stack-db`. Every `stack` command loads this module, so at load it imports nothing but its command table and the core's contracts: each command's module, the migrate step, the doctor's checks and the part in `stack launch` load only when they run.
import {
  BLOCK_FILES,
  type DoctorCheck,
  packageBlocks,
  type StackFactory,
  type StackPackage,
  starterFileChecks,
} from "@wwchen/stack";
import { dbCommands } from "./cli/commands.ts";

/** `blocks/` sits beside `src/` and `dist/`, so one relative path serves both and an installed package. */
const BLOCKS = new URL("../blocks/", import.meta.url);

/** The files the database owns in an app, each read from `files/` at its own path. */
const FILES = new URL("../files/", import.meta.url);

/** The app's own files the database's commands read: drizzle-kit's config and the schema it names (the migrate step, `dev-setup`, `db:generate`, `db:check`, `db:upgrade`), and the client and seed `neon seed` and `dev --pglite` run. */
const STARTER_FILES = [
  "drizzle.config.ts",
  "src/db/schema.ts",
  "src/lib/db.ts",
  "db/seed.ts",
] as const;

/** The section of the README that shows them. */
const STARTER_SECTION = "Adding the database to an app created without one";

/** The database's variables and the Neon integration, checked by `stack doctor`; named, so a failure names it. */
const databaseChecks: DoctorCheck = async (facts) =>
  (await import("./doctor.ts")).databaseChecks(facts);

/**
 * The database's package, which takes no settings: the Neon branch commands (`with-neon`, `dev`, `dev-setup`, `run`, `neon`) and the migration commands (`db:check`, `db:generate`, `db:upgrade`); the migrate step `stack vercel-build` runs before `next build`; its agent rules, `.gitignore` entries and `.env.example` variables for the data layer, which `stack sync` writes; its `stack doctor` checks; `stack check`'s checks that the app has the files its commands read, and that every schema change has its migration; its part in `stack launch`; and the pieces `stack sync` wires into the app's generated modules: its env fragment, its health check and the migrations folder the health route reads.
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
    blocks: packageBlocks(BLOCKS, [
      BLOCK_FILES.agents,
      BLOCK_FILES.claude,
      BLOCK_FILES.gitignore,
      BLOCK_FILES.envExample,
    ]),
    files: [
      {
        path: ".claude/rules/stack-database.md",
        source: new URL(".claude/rules/stack-database.md", FILES),
      },
    ],
    runtime: {
      env: { from: "@wwchen/stack-db/env", name: "dbEnv" },
      health: { from: "@wwchen/stack-db/health", name: "databaseCheck" },
      tracing: { "/api/health": ["./drizzle/**"] },
    },
    checks: [
      ...starterFileChecks("@wwchen/stack-db", STARTER_SECTION, STARTER_FILES),
      {
        name: "db:check",
        run: async (ctx) => (await import("./cli/db.ts")).checkMigrations(ctx),
      },
    ],
    launch: async (run) => (await import("./launch.ts")).databaseLaunch(run),
  } satisfies StackPackage;
}

export default db satisfies StackFactory;
