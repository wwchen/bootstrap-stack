// `stack run <script> [args...]` — runs one of the app's own scripts (`scripts/backfill.ts`, say) with this Node, type stripping and all, and the environment every other command gives the app: your Neon dev branch unless DATABASE_URL or ENV_FILE says otherwise, then the app's `.env` (or the file ENV_FILE names) for whatever is still unset. ENV_FILE is also the deliberate production opt-in, exactly as for `databaseEnv` (`@wwchen/stack-db/branches`). The arguments and the exit code pass through.
import { resolve } from "node:path";
import { assertDevDatabase } from "../target.ts";
import { type DbCli, loadAppEnv } from "./context.ts";
import { devBranchEnv } from "./neon.ts";

export async function runScript(cli: DbCli, [script, ...args]: string[]): Promise<number> {
  if (!script) {
    cli.error("usage: stack run <script> [args...]");
    return 2;
  }
  Object.assign(cli.env, await devBranchEnv(cli));
  loadAppEnv(cli);
  // The same refusal the app's own db.ts makes, applied before the script starts: production only with ENV_FILE.
  for (const url of [cli.env.DATABASE_URL, cli.env.DATABASE_URL_UNPOOLED]) {
    if (!url?.trim()) continue;
    assertDevDatabase(url, {
      nodeEnv: cli.env.NODE_ENV,
      allowRemote: cli.env.ALLOW_REMOTE_DATABASE,
      envFile: cli.env.ENV_FILE,
      productionHost: cli.env.PRODUCTION_DATABASE_HOST,
    });
  }
  const { code } = await cli.exec(cli.execPath, [resolve(cli.cwd, script), ...args], {
    env: cli.env,
    inherit: true,
  });
  return code;
}
