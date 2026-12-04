// `stack dev [--pglite] [next dev args]` — the app's dev server.
//
// - Plain: `next dev` on your Neon dev branch, as `stack with-neon next dev`.
// - `--pglite`: no Neon at all. PGlite (the app's own devDependency) is served on a free loopback port with its data in `.local-db/`, migrated with the app's migrations, seeded with its `db/seed.ts` the first time, and `next dev` runs against it. The server stops when `next dev` exits. Delete `.local-db/` to start again from the seed.
//
// PGlite serves one connection at a time: while `next dev` runs, nothing else (a script, a migration) can use the database.
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { type DbCli, loadAppEnv } from "./context.ts";
import { migrate, runAppSeed, withNeon } from "./neon.ts";

/** Where `--pglite` keeps its database, at the app's root; git-ignored by the stack's block. */
export const LOCAL_DB_DIR = ".local-db";

export async function dev(cli: DbCli, args: string[]): Promise<number> {
  const local = args.includes("--pglite");
  const nextArgs = args.filter((arg) => arg !== "--pglite");
  if (!local) return withNeon(cli, ["pnpm", "exec", "next", "dev", ...nextArgs]);
  return devPglite(cli, nextArgs);
}

async function devPglite(cli: DbCli, nextArgs: string[]): Promise<number> {
  const dataDir = join(cli.cwd, LOCAL_DB_DIR);
  const fresh = !existsSync(dataDir);
  mkdirSync(dataDir, { recursive: true });
  const server = await cli.startLocalDatabase(dataDir).catch((error: unknown) => {
    if (fresh) rmSync(dataDir, { recursive: true, force: true });
    throw error;
  });
  let ready = false;
  // Ctrl-C reaches every process in the terminal's group: `next dev` and a migration stop on their own, and this one waits for them, then stops the database and removes a new one it could not finish.
  let interrupted = false;
  const onSignal = () => {
    interrupted = true;
  };
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);
  try {
    cli.error(`[local] PGlite on ${server.url}, data in ${LOCAL_DB_DIR}/`);
    // Every child, and the app's modules imported here, read this database and never Neon's: what is set here wins over `.env`, and an empty UNPOOLED keeps one from `.env` (a Neon branch's direct URL) from sending the migration elsewhere.
    Object.assign(cli.env, { DATABASE_URL: server.url, DATABASE_URL_UNPOOLED: "" });
    loadAppEnv(cli);

    const migrated = await migrate(cli, cli.env);
    if (migrated !== 0) {
      cli.error(`[local] the migration failed (exit ${migrated}); not starting next dev.`);
      return migrated;
    }
    if (interrupted) return 130;
    if (fresh) {
      await runAppSeed(cli);
      cli.error("[local] seeded from db/seed.ts");
    }
    if (interrupted) return 130;
    ready = true;
    const { code } = await cli.exec("pnpm", ["exec", "next", "dev", ...nextArgs], {
      env: cli.env,
      inherit: true,
    });
    return code;
  } finally {
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);
    await server.stop();
    // A database this run created but could not migrate or seed would never be seeded again.
    if (fresh && !ready) rmSync(dataDir, { recursive: true, force: true });
  }
}
