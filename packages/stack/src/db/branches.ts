// `@wwchen/stack/db/branches`: the Neon branch a package's command works on, for a command that reaches the app's database. Its own export, never re-exported from `@wwchen/stack/db`: the app's runtime bundles that one, and this module loads the CLI's Neon helpers.
import { loadAppEnv, resolveDeps } from "../cli/context.ts";
import { devBranchEnv, previewBranchEnv } from "../cli/neon.ts";
import type { CommandContext } from "../stack/contracts.ts";

/** Loads the app's `.env`, or the file `ENV_FILE` names (the deliberate production opt-in), into `ctx.env`, filling in only what is still unset: what every `stack` command that runs the app's code does after `databaseEnv`. */
export { loadAppEnv };

/**
 * The variables that point a command at its database, to assign onto `ctx.env` before the app's modules load: your Neon dev branch's URLs and production's host (`dev/<username>`, or NEON_DEV_BRANCH), or nothing when DATABASE_URL or ENV_FILE already names a database. With `preview`, the shared `preview` branch's, refusing when DATABASE_URL or ENV_FILE is also set, and refusing a `preview` that is production's database. Every refusal throws with the reason; the Neon CLI runs through `ctx.exec`, and `[neon] <branch>` goes to `ctx.error`.
 */
export async function databaseEnv(
  ctx: Pick<CommandContext, "cwd" | "env" | "exec" | "log" | "error">,
  opts: { preview: boolean; username?: string },
): Promise<Record<string, string>> {
  const cli = resolveDeps({
    cwd: ctx.cwd,
    env: ctx.env,
    exec: ctx.exec,
    log: ctx.log,
    error: ctx.error,
    ...(opts.username === undefined ? {} : { username: opts.username }),
  });
  return opts.preview ? previewBranchEnv(cli) : devBranchEnv(cli);
}
