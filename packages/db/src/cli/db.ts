// `stack db:check` — fails when the app's `src/db/schema.ts` has changes `drizzle/` has no migration for: a package table that changed in an upgrade, or the app's own, never generated. App CI runs it.
//
// `stack db:generate <name> [drizzle-kit flags]` — the app's `pnpm db:generate`: drizzle-kit generate with a name the person chose, so `drizzle/` says what each migration does instead of drizzle-kit's random words. Flags after the name pass through (`--custom` for an empty migration to write by hand).
//
// `stack db:upgrade` — after the stack is upgraded, generates the migration for its tables' changes (`stack_<version>`), so the app's one history carries them. Copier runs it after `pnpm install`.
//
// Both run in the app's root and import its schema with Node's type stripping, so it must use relative `.ts` imports.
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { CommandContext } from "@wwchen/stack";
import { pendingStatements } from "../schema-changes.ts";
import { DB_PACKAGE, type DbCli } from "./context.ts";

/** The app's schema, which drizzle.config.ts names. */
const SCHEMA = "src/db/schema.ts";

async function pending(ctx: Pick<CommandContext, "cwd" | "importApp">): Promise<string[]> {
  const schema = await ctx.importApp(SCHEMA);
  return pendingStatements(schema, join(ctx.cwd, "drizzle"));
}

function unmigrated(statements: string[]): string {
  return `src/db/schema.ts has changes drizzle/ has no migration for:\n\n${statements.join("\n")}\n\nRun \`pnpm db:generate <name>\`, review the SQL and commit it.`;
}

export async function dbCheck(cli: DbCli): Promise<number> {
  const statements = await pending(cli);
  if (statements.length === 0) return 0;
  cli.error(unmigrated(statements));
  return 1;
}

/** `stack check`'s step: what `stack db:check` reports, thrown. An app with no schema has nothing to compare: the check of the database's files names it. */
export async function checkMigrations(ctx: CommandContext): Promise<void> {
  if (!existsSync(join(ctx.cwd, SCHEMA))) return;
  const statements = await pending(ctx);
  if (statements.length > 0) throw new Error(unmigrated(statements));
}

/** A name says what the migration does, in snake_case. `stack_` is the upgrade's, so an app's own migration never reads as the stack's. */
const MIGRATION_NAME = /^[a-z][a-z0-9_]*$/;

export async function dbGenerate(cli: DbCli, [name, ...flags]: string[]): Promise<number> {
  if (!name || !MIGRATION_NAME.test(name)) {
    cli.error(
      "usage: stack db:generate <name> [drizzle-kit flags]\nName the migration for what it does, in snake_case: add_widgets, drop_legacy_tokens.",
    );
    return 2;
  }
  if (name.startsWith("stack_")) {
    cli.error(
      `${name}: names starting stack_ are the stack upgrade's own; name the change itself.`,
    );
    return 2;
  }
  return (
    await cli.exec("pnpm", ["exec", "drizzle-kit", "generate", "--name", name, ...flags], {
      inherit: true,
    })
  ).code;
}

export async function dbUpgrade(cli: DbCli): Promise<number> {
  if ((await pending(cli)).length === 0) return 0;
  const name = `stack_${DB_PACKAGE.version.replaceAll(".", "_")}`;
  cli.log(`generating drizzle/ migration ${name} for the schema's changes`);
  return (
    await cli.exec("pnpm", ["exec", "drizzle-kit", "generate", "--name", name], { inherit: true })
  ).code;
}
