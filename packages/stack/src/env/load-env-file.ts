import { readFileSync } from "node:fs";

/**
 * Zero-dependency `.env` loader for every entry point Next.js does not boot (drizzle config,
 * test setup, scripts). Rules:
 *
 *  - never overrides a variable that is already set: real process env always wins, which is what
 *    makes this safe on Vercel and in CI;
 *  - never throws when the file is absent, since production supplies real env vars. A file named
 *    with `ENV_FILE` is different: the command asked for that file, so a missing one throws rather
 *    than surfacing later as some unrelated variable being unset;
 *  - no interpolation, no `export` keyword handling. Keep `.env` boring.
 *
 * With no `path`, the file is `target.ENV_FILE` if set, else `.env`. A `path` passed explicitly
 * that does not exist is skipped silently; only `ENV_FILE` is treated as an explicit request.
 */
export function loadEnvFile(
  path?: string,
  target: Record<string, string | undefined> = process.env,
): void {
  const envFile = target.ENV_FILE?.trim() ? target.ENV_FILE : undefined;
  const named = path === undefined ? envFile : undefined;
  const file = path ?? named ?? ".env";

  let contents: string;
  try {
    // Runtime only, from the working directory: not a file for the bundler to trace.
    contents = readFileSync(/* turbopackIgnore: true */ file, "utf8");
  } catch (error) {
    // Only "not there" is expected (production and CI have no .env); EACCES, EISDIR and the like
    // are real problems and must not look like an absent file.
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    if (named !== undefined) {
      throw new Error(`ENV_FILE=${file}: no such file. Create it, or unset ENV_FILE.`);
    }
    return;
  }

  for (const rawLine of contents.split("\n")) {
    const line = rawLine.trim();
    if (line.length === 0 || line.startsWith("#")) continue;

    const eq = line.indexOf("=");
    if (eq <= 0) continue;

    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      value.length >= 2 &&
      ((value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'")))
    ) {
      value = value.slice(1, -1);
    }

    if (target[key] === undefined) target[key] = value;
  }
}
