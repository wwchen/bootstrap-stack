// Your Neon branches, driven through the Neon CLI rather than a `.env` file. `stack dev-setup` makes your dev branch, `stack with-neon` hands its connection to every local command, and `stack neon seed` / `reset-preview` keep the two shared branches. Needs the Neon CLI signed in (`neon auth`) or NEON_API_KEY, and NEON_PROJECT_ID in the environment.
//
// Runs before any database is set, so it reads the command's own `env`, never the app's validated env.
//
// The branch tree: production -> `seed` (the app's migrations and seed rows, no production data) -> `dev/<user>` for each developer and one shared `preview`. Nothing local or preview is ever cut from production, so production's data never leaves it. Production is the project's default branch, whatever it is named (Neon calls a new project's `main`): `defaultBranch`.
import { type CommandContext, type Env, VERCEL_TARGET } from "@wwchen/stack";
import { linkedProject, listEnvs } from "@wwchen/stack/vercel";
import { endpointOf } from "../target.ts";
import { type DbCli, loadAppEnv } from "./context.ts";

export const SEED = "seed";
export const PREVIEW = "preview";

export type Branch = { id: string; name: string; default: boolean; parent_id?: string };

/** Where the new seed is built; it takes the name `seed` only once it is clean. */
export const SEED_NEXT = "seed-next";

export function projectId(env: Env): string {
  const id = env.NEON_PROJECT_ID?.trim();
  if (!id) {
    throw new Error(
      "NEON_PROJECT_ID is not set. Export your Neon project's id (Neon console -> Project settings).",
    );
  }
  return id;
}

/**
 * Refuses a dev branch name that is not a dev branch: production (whatever this project calls its default branch, and the name `production` itself), the shared `seed` and `preview`, and `seed-next` (the seed being built, which may briefly hold production's data). One check for every command that uses your dev branch: with-neon, dev-setup, and a package's command through `databaseEnv`.
 */
export function assertDevBranchName(name: string, production: Branch): void {
  const yours = "set NEON_DEV_BRANCH to your own branch (default dev/<os user>)";
  if (name === production.name || name === "production") {
    throw new Error(
      `${name} is production, not a dev branch: production commands use ENV_FILE=<production env file>; ${yours}.`,
    );
  }
  if (name === SEED || name === SEED_NEXT || name === PREVIEW) {
    throw new Error(`${name} is a shared branch, not a dev branch; ${yours}.`);
  }
}

/** `dev/<os user>` unless NEON_DEV_BRANCH names another. */
export const devBranchName = (cli: DbCli): string =>
  cli.env.NEON_DEV_BRANCH?.trim() || `dev/${cli.username}`;

/** Runs `neon <args> --project-id <id>`; stdout trimmed, a failure is the CLI's own message plus the exit code. */
async function neon(cli: DbCli, args: string[]): Promise<{ stdout: string; code: number }> {
  const { stdout, code } = await cli.exec("neon", [...args, "--project-id", projectId(cli.env)]);
  return { stdout: stdout.trim(), code };
}

async function neonOk(cli: DbCli, args: string[]): Promise<string> {
  const { stdout, code } = await neon(cli, args);
  if (code !== 0) throw new Error(`neon ${args.slice(0, 2).join(" ")} failed (exit ${code}).`);
  return stdout;
}

async function neonJson<T>(cli: DbCli, args: string[]): Promise<T> {
  return JSON.parse(await neonOk(cli, [...args, "--output", "json"])) as T;
}

const listBranches = (cli: DbCli): Promise<Branch[]> =>
  neonJson<Branch[]>(cli, ["branches", "list"]);

export async function findBranch(cli: DbCli, name: string): Promise<Branch | undefined> {
  return (await listBranches(cli)).find((b) => b.name === name);
}

/** Production: the project's default branch (Neon's `default` flag), not a branch name. */
export function defaultBranch(branches: Branch[]): Branch {
  const production = branches.find((b) => b.default);
  if (!production) {
    throw new Error(
      "the Neon project has no default branch, so there is no production to tell apart; set one in the Neon console.",
    );
  }
  return production;
}

/**
 * The variables local work needs: `branch`'s URLs, and the host of production (the default branch; `production` when the caller already has it, else listed).
 */
export async function branchEnv(
  cli: DbCli,
  branch: string,
  production?: Branch,
): Promise<Record<string, string>> {
  const productionId = (production ?? defaultBranch(await listBranches(cli))).id;
  const [pooled, direct, productionUrl] = await Promise.all([
    neonOk(cli, ["connection-string", branch, "--pooled"]),
    neonOk(cli, ["connection-string", branch]),
    neonOk(cli, ["connection-string", productionId]),
  ]);
  return {
    DATABASE_URL: pooled,
    DATABASE_URL_UNPOOLED: direct,
    // Keeps assertDevDatabase armed: it refuses this host and allows the dev branch.
    PRODUCTION_DATABASE_HOST: new URL(productionUrl).hostname,
  };
}

/** Cuts `name` from `parent`; undefined when the Neon CLI refuses. */
async function createBranch(cli: DbCli, name: string, parent: string, extra: string[] = []) {
  const created = await neon(cli, [
    "branches",
    "create",
    "--name",
    name,
    "--parent",
    parent,
    ...extra,
    "--output",
    "json",
  ]);
  if (created.code !== 0) return undefined;
  return (JSON.parse(created.stdout) as { branch: Branch }).branch;
}

/** Deletes `name` if it exists, then cuts it afresh from `parent`; the new branch. */
async function recreate(cli: DbCli, name: string, parent: string) {
  const existing = await findBranch(cli, name);
  if (existing) await neonOk(cli, ["branches", "delete", existing.id]);
  return createBranch(cli, name, parent);
}

/** The migrations, run against whatever database `env` names, through the direct endpoint. */
export async function migrate(cli: Pick<CommandContext, "exec">, env: Env): Promise<number> {
  return (await cli.exec("pnpm", ["exec", "drizzle-kit", "migrate"], { env, inherit: true })).code;
}

/**
 * `stack with-neon <command> [args]` — runs a local command against your Neon dev branch with no `.env`: the connection strings and production's host come from the Neon CLI on every run.
 *
 * Steps aside, and runs the command untouched, when something else already says where the database is: DATABASE_URL in the environment (Vercel, an e2e run, a local Postgres), ENV_FILE (a deliberate production command). A `.env` never decides: what this sets wins over it, in Next and in `loadEnvFile` alike.
 */
export async function withNeon(cli: DbCli, [command, ...args]: string[]): Promise<number> {
  if (!command) {
    cli.error("usage: stack with-neon <command> [args]");
    return 2;
  }
  const env = { ...cli.env, ...(await devBranchEnv(cli)) };
  return (await cli.exec(command, args, { env, inherit: true })).code;
}

/**
 * Your dev branch's `branchEnv`, as `with-neon` hands it to a command; nothing (`{}`) when DATABASE_URL or ENV_FILE already says where the database is. Refuses the default branch.
 */
export async function devBranchEnv(cli: DbCli): Promise<Record<string, string>> {
  if (cli.env.DATABASE_URL || cli.env.ENV_FILE) return {};
  const name = devBranchName(cli);
  const branches = await listBranches(cli);
  const production = defaultBranch(branches);
  assertDevBranchName(name, production);
  const branch = branches.find((b) => b.name === name);
  if (!branch) {
    throw new Error(`no branch ${name} yet; run \`stack dev-setup\` once.`);
  }
  const env = await branchEnv(cli, branch.id, production);
  cli.error(`[neon] ${name}`);
  return env;
}

/**
 * The shared `preview` branch's `branchEnv`, for a package's command run with `--preview` (`databaseEnv({ preview: true })`): previews hold only `db/seed.ts`'s rows, so this is how a developer changes what one holds. `--preview` names the database, so DATABASE_URL or ENV_FILE set as well is refused rather than overridden, as is a `preview` that is the default branch or answers with production's endpoint.
 */
export async function previewBranchEnv(cli: DbCli): Promise<Record<string, string>> {
  if (cli.env.DATABASE_URL || cli.env.ENV_FILE) {
    throw new Error("--preview names the database itself; unset DATABASE_URL and ENV_FILE.");
  }
  const branches = await listBranches(cli);
  const production = defaultBranch(branches);
  const branch = branches.find((b) => b.name === PREVIEW);
  if (!branch) {
    throw new Error(`no ${PREVIEW} branch yet; run \`stack neon reset-preview\` first.`);
  }
  const env = await branchEnv(cli, branch.id, production);
  const productionEndpoint = endpointOf(env.PRODUCTION_DATABASE_HOST as string);
  if (
    branch.default ||
    endpointOf(env.DATABASE_URL as string) === productionEndpoint ||
    endpointOf(env.DATABASE_URL_UNPOOLED as string) === productionEndpoint
  ) {
    throw new Error(`${PREVIEW} is production's database; refusing to change it.`);
  }
  cli.error(`[neon] ${PREVIEW}`);
  return env;
}

/**
 * `stack dev-setup` — once per developer: makes your Neon dev branch from `seed` (never from production) if it does not exist yet (`dev/<os user>`, or NEON_DEV_BRANCH) and migrates it. Safe to re-run. There is no `.env` to write: `stack with-neon` reads the branch from the Neon CLI on every command.
 */
export async function devSetup(cli: DbCli): Promise<number> {
  const name = devBranchName(cli);
  const branches = await listBranches(cli);
  const production = defaultBranch(branches);
  assertDevBranchName(name, production);
  let branch = branches.find((b) => b.name === name);
  if (branch) {
    cli.log(`[dev-setup] using ${name} (${branch.id})`);
  } else {
    if (!branches.some((b) => b.name === SEED)) {
      throw new Error(`no \`${SEED}\` branch to cut ${name} from; run \`stack neon seed\` first.`);
    }
    branch = (await recreate(cli, name, SEED)) ?? undefined;
    if (!branch) throw new Error(`could not create ${name} from ${SEED}.`);
    cli.log(`[dev-setup] created ${name} (${branch.id}) from ${SEED}`);
  }

  const status = await migrate(cli, {
    ...cli.env,
    ...(await branchEnv(cli, branch.id, production)),
  });
  if (status === 0) cli.log("[dev-setup] done — `stack with-neon pnpm dev` serves the app");
  return status;
}

/**
 * Schemas Neon's own services install, which hold functions and settings rather than anyone's rows: `auth` is the pg_session_jwt extension the Data API installs (Neon: "do not install this extension manually"), `pgrst` is the Data API's PostgREST configuration. Left in place so the branch keeps working like any other. Neon Auth's `neon_auth` is *not* here: it holds users.
 */
export const NEON_SCHEMAS: readonly string[] = ["auth", "pgrst"];

const isKept = (schema: string) =>
  schema === "information_schema" || schema.startsWith("pg_") || NEON_SCHEMAS.includes(schema);

const quoteIdent = (name: string) => `"${name.replaceAll('"', '""')}"`;
const quoteLiteral = (value: string) => `'${value.replaceAll("'", "''")}'`;

/**
 * Empties a database down to an empty `public`: drops every schema but Postgres's own (`pg_catalog`, `pg_toast*`, `information_schema`, any `pg_*`) and Neon's service schemas, with everything in them — tables, rows, drizzle's journal, Neon Auth's users. Then the migrations run from nothing, as on a new database. A schema-only branch needs this as much as a full copy: it keeps drizzle's journal *table* but not its rows, so migrate would re-run 0000 into tables that already exist. Large objects belong to the database rather than to a schema, so no drop removes them: every one is unlinked too.
 *
 * Neon's schemas are kept by name, so first it checks they hold what Neon puts there: functions and settings, no rows. A table, partitioned table, materialized view, sequence or foreign table in one (an app's own `auth.accounts`, say) would carry production's rows into the seed, so it refuses before dropping anything.
 */
export async function emptyDatabase(
  sql: (statement: string) => Promise<Record<string, unknown>[]>,
): Promise<string[]> {
  const held = await sql(
    "SELECT n.nspname, c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace " +
      `WHERE n.nspname IN (${NEON_SCHEMAS.map(quoteLiteral).join(", ")}) ` +
      "AND c.relkind IN ('r', 'p', 'm', 'S', 'f') ORDER BY 1, 2",
  );
  if (held.length > 0) {
    const names = held.map((r) => `${String(r.nspname)}.${String(r.relname)}`);
    throw new Error(
      `${names.join(", ")} ${names.length === 1 ? "is a relation" : "are relations"} in a schema kept as Neon's own (${NEON_SCHEMAS.join(", ")}), ` +
        "so it could carry production's rows into the seed. Refusing; move the app's tables out of those schemas.",
    );
  }
  const rows = await sql("SELECT nspname FROM pg_namespace");
  const dropped = rows.map((r) => String(r.nspname)).filter((name) => !isKept(name));
  if (dropped.length > 0) await sql(`DROP SCHEMA ${dropped.map(quoteIdent).join(", ")} CASCADE`);
  await sql("SELECT lo_unlink(oid) FROM pg_largeobject_metadata");
  await sql("CREATE SCHEMA public");
  await sql("GRANT USAGE ON SCHEMA public TO PUBLIC");
  return dropped;
}

/**
 * `stack neon seed` — (re)creates the `seed` branch: exactly the app's migrations plus its seed rows, and none of production's data. Cuts it from production (the project's default branch) as Neon's `--schema-only` branch (a normal branch where that is unsupported), empties it of every non-system schema either way (`emptyDatabase`), migrates it from nothing and runs the app's `db/seed.ts`: `export default async function seed(db)`.
 *
 * The new seed is built as `seed-next` and takes the name `seed` only once it is clean, so a failure part-way never leaves a branch holding production's data under the name every dev and preview branch is cut from; `seed-next` is deleted on any failure. Neon will not delete a branch that has children, so a seed with dev/preview branches on it is refused up front: remove them yourself (this never deletes them).
 */
export async function neonSeed(cli: DbCli): Promise<number> {
  projectId(cli.env);
  const branches = await listBranches(cli);
  const production = defaultBranch(branches);
  const old = branches.find((b) => b.name === SEED);
  const children = old ? branches.filter((b) => b.parent_id === old.id) : [];
  if (children.length > 0) {
    const names = children.map((b) => b.name);
    throw new Error(
      `${SEED} has child branches (${names.join(", ")}), and Neon will not delete a branch that has children. ` +
        `Delete them first (${names.map((n) => `\`neon branches delete ${n}\``).join(", ")}), ` +
        `then re-run; re-cut ${PREVIEW} with \`stack neon reset-preview\` and your dev branch with \`stack dev-setup\` afterwards.`,
    );
  }
  const stale = branches.find((b) => b.name === SEED_NEXT);
  if (stale) await neonOk(cli, ["branches", "delete", stale.id]);

  let next = await createBranch(cli, SEED_NEXT, production.name, ["--schema-only"]);
  const schemaOnly = next !== undefined;
  next ??= await createBranch(cli, SEED_NEXT, production.name);
  if (!next) throw new Error(`could not create the ${SEED} branch from ${production.name}.`);

  try {
    cli.log(
      schemaOnly
        ? `[seed] built ${SEED_NEXT} (schema only)`
        : `[seed] built ${SEED_NEXT}; --schema-only is unsupported here, so it is a full copy`,
    );
    const env = await branchEnv(cli, next.id, production);
    const direct = env.DATABASE_URL_UNPOOLED as string;
    // The destructive step below must be pointed at the new branch, never at production.
    if (endpointOf(direct) === endpointOf(env.PRODUCTION_DATABASE_HOST as string)) {
      throw new Error(
        `${SEED_NEXT} resolves to production's endpoint (${new URL(direct).hostname}); refusing to touch it.`,
      );
    }
    const dropped = await emptyDatabase((statement) => cli.sql(direct, statement));
    cli.log(`[seed] emptied ${SEED_NEXT} (dropped ${dropped.join(", ") || "nothing"})`);

    // The app's modules read process.env: the branch's connection wins over its `.env`.
    Object.assign(cli.env, env);
    loadAppEnv(cli);
    const status = await migrate(cli, cli.env);
    if (status !== 0) {
      await deleteOrWarn(cli, next);
      return status;
    }

    await runAppSeed(cli);
  } catch (error) {
    await deleteOrWarn(cli, next);
    throw error;
  }

  // Clean: now it replaces the old seed. From here `seed-next` holds only the fixtures, so a failure leaves it in place and says how to finish.
  const rename = `\`neon branches rename ${SEED_NEXT} ${SEED}\``;
  if (old) {
    const deleted = await neon(cli, ["branches", "delete", old.id]);
    if (deleted.code !== 0) {
      throw new Error(
        `could not delete the old ${SEED} (exit ${deleted.code}); it is unchanged. ${SEED_NEXT} is built and clean: ` +
          `finish by hand with \`neon branches delete ${SEED}\`, then ${rename}.`,
      );
    }
  }
  const renamed = await neon(cli, ["branches", "rename", next.id, SEED]);
  if (renamed.code !== 0) {
    throw new Error(
      `could not rename ${SEED_NEXT} to ${SEED} (exit ${renamed.code})${old ? `; the old ${SEED} is already deleted` : ""}. ` +
        `${SEED_NEXT} is built and clean: finish by hand with ${rename}.`,
    );
  }
  cli.log(`[seed] ${SEED} is ready`);
  return 0;
}

/**
 * Runs the app's `db/seed.ts` (`export default async function seed(db)`) on the app's own `db` (`src/lib/db.ts`), wherever `cli.env` points it, then closes that client's pool: on PGlite it holds the one connection the server allows.
 */
export async function runAppSeed(cli: DbCli): Promise<void> {
  const { db } = await cli.importApp("src/lib/db.ts");
  const seedFn = (await cli.importApp("db/seed.ts")).default;
  if (!db || typeof seedFn !== "function") {
    throw new Error("src/lib/db.ts must export `db` and db/seed.ts a default `seed(db)` function.");
  }
  try {
    await seedFn(db);
  } finally {
    const client = (db as { $client?: { end?: () => Promise<void> } }).$client;
    if (typeof client?.end === "function") await client.end();
  }
}

/**
 * Deletes a half-built `seed-next`; the failure being reported comes first, so this only warns. But loudly: until it is emptied, a full-copy `seed-next` holds production's data.
 */
async function deleteOrWarn(cli: DbCli, branch: Branch): Promise<void> {
  const code = await neon(cli, ["branches", "delete", branch.id]).then(
    (result) => result.code,
    () => -1,
  );
  if (code !== 0) {
    cli.error(
      `[seed] DELETE ${branch.name} BY HAND — it may hold production data. ` +
        `Cleanup failed (exit ${code}); run \`neon branches delete ${branch.name}\` now.`,
    );
  }
}

/**
 * Refuses `--set-vercel` when a variable it would replace is one Vercel variable for Preview and another environment. Reads metadata only, never a value.
 */
async function refuseSharedPreviewVariables(cli: DbCli): Promise<void> {
  const { envs } = await listEnvs(cli, linkedProject(cli));
  for (const { name } of PREVIEW_VARIABLES) {
    for (const v of envs) {
      if (v.key !== name || !v.target.includes(VERCEL_TARGET.preview)) continue;
      const others = v.target.filter((t) => t !== VERCEL_TARGET.preview);
      if (others.length > 0) {
        throw new Error(
          `${name} is one Vercel variable for Preview and ${others.join(", ")}; --set-vercel would change it there too. In Vercel, take Preview off it (Settings, Environment Variables), then run this again. Nothing was changed.`,
        );
      }
    }
  }
}

/** The Preview variables `--set-vercel` writes, and which of the branch's URLs each holds. */
export const PREVIEW_VARIABLES = [
  { name: "DATABASE_URL", pooled: true },
  { name: "DATABASE_URL_UNPOOLED", pooled: false },
] as const;

/**
 * `stack neon reset-preview [--set-vercel]` — (re)creates the one shared `preview` branch from `seed`. A build cannot change the DATABASE_URL a preview deployment uses at runtime, so previews share this branch, and `stack vercel-build` migrates it on each preview build; run this again to start it clean.
 *
 * Without `--set-vercel` it prints the pooled URL, to set by hand as Preview's DATABASE_URL. With it, it writes the pooled URL as DATABASE_URL and the direct one as DATABASE_URL_UNPOOLED into the linked Vercel project, Preview only, as sensitive variables replacing any there, and prints neither. Each value is read from the Neon CLI in full before `vercel env add` starts, then handed over on its stdin: never in its arguments, where `ps` would show it, and never piped from a command still running, which `vercel env add` would read as empty.
 */
export async function resetPreview(cli: DbCli, args: string[] = []): Promise<number> {
  const setVercel = args.includes("--set-vercel");
  // Before anything changes: `vercel env add --environment preview --force` on a variable that Production (or Development) shares with Preview could rewrite it for them too, pointing production at the preview branch. Only a Preview-only variable may be replaced.
  if (setVercel) await refuseSharedPreviewVariables(cli);
  if (!(await findBranch(cli, SEED))) {
    throw new Error(`no \`${SEED}\` branch to cut ${PREVIEW} from; run \`stack neon seed\` first.`);
  }
  const preview = await recreate(cli, PREVIEW, SEED);
  if (!preview) throw new Error(`could not create ${PREVIEW} from ${SEED}.`);
  if (!setVercel) {
    cli.error(
      `[preview] created ${PREVIEW} from ${SEED}; set this as Preview DATABASE_URL on Vercel:`,
    );
    cli.log(await neonOk(cli, ["connection-string", preview.id, "--pooled"]));
    return 0;
  }

  cli.error(`[preview] created ${PREVIEW} from ${SEED}`);
  const production = defaultBranch(await listBranches(cli));
  const productionUrl = await neonOk(cli, ["connection-string", production.id]);
  const values: { name: string; value: string }[] = [];
  for (const { name, pooled } of PREVIEW_VARIABLES) {
    const value = await neonOk(cli, [
      "connection-string",
      preview.id,
      ...(pooled ? ["--pooled"] : []),
    ]);
    if (!value) throw new Error(`neon connection-string returned nothing for ${PREVIEW}.`);
    // The same backstop `vercel-build` applies: Preview must never be handed production.
    if (endpointOf(value) === endpointOf(productionUrl)) {
      throw new Error(
        `${PREVIEW}'s ${pooled ? "pooled" : "direct"} URL resolves to production's endpoint; refusing to set it on Vercel.`,
      );
    }
    values.push({ name, value });
  }
  for (const { name, value } of values) {
    const { code } = await cli.exec(
      "vercel",
      [
        "env",
        "add",
        name,
        "--environment",
        VERCEL_TARGET.preview,
        "--sensitive",
        "--force",
        "--yes",
      ],
      { input: value },
    );
    if (code !== 0) {
      throw new Error(
        `vercel env add ${name} failed (exit ${code}). Is the Vercel CLI signed in (\`vercel login\`) ` +
          "and this directory linked (`vercel link`)? Re-run with --set-vercel once it is.",
      );
    }
    cli.error(`[preview] set ${name} on Vercel (Preview, sensitive)`);
  }
  cli.log(
    `[preview] Vercel's Preview DATABASE_URL and DATABASE_URL_UNPOOLED now point at ${PREVIEW}; redeploy a preview to use them.`,
  );
  return 0;
}

/** `stack neon seed` and `stack neon reset-preview [--set-vercel]`: the shared branches' commands. */
export async function neonCommand(cli: DbCli, [sub, ...rest]: string[]): Promise<number> {
  if (sub === "seed") return neonSeed(cli);
  if (sub === "reset-preview") return resetPreview(cli, rest);
  cli.error("usage: stack neon seed | stack neon reset-preview [--set-vercel]");
  return 2;
}
