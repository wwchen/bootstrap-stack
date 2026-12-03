// `stack db:check` — fails when the app's `src/db/schema.ts` has changes `drizzle/` has no migration for: a package table that changed in an upgrade, or the app's own, never generated. App CI runs it.
//
// `stack db:upgrade` — after the stack is upgraded, generates the migration for its tables' changes (`stack_<version>`), so the app's one history carries them. Copier runs it after `pnpm install`.
//
// Both run in the app's root and import its schema with Node's type stripping, so it must use relative `.ts` imports.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pendingStatements } from "../db/schema-changes.ts";
import { type Cli, importApp } from "./context.ts";

/** `package.json` sits two levels above both `src/cli/` and `dist/cli/`. */
const STACK_VERSION = (
  JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as {
    version: string;
  }
).version;

async function pending(cli: Cli): Promise<string[]> {
  const schema = await importApp(cli, "src/db/schema.ts");
  return pendingStatements(schema, join(cli.cwd, "drizzle"));
}

export async function dbCheck(cli: Cli): Promise<number> {
  const statements = await pending(cli);
  if (statements.length === 0) return 0;
  cli.error(
    `src/db/schema.ts has changes drizzle/ has no migration for:\n\n${statements.join("\n")}\n\nRun \`pnpm exec drizzle-kit generate\`, review the SQL and commit it.`,
  );
  return 1;
}

export async function dbUpgrade(cli: Cli): Promise<number> {
  if ((await pending(cli)).length === 0) return 0;
  const name = `stack_${STACK_VERSION.replaceAll(".", "_")}`;
  cli.log(`generating drizzle/ migration ${name} for the schema's changes`);
  return (
    await cli.exec("pnpm", ["exec", "drizzle-kit", "generate", "--name", name], { inherit: true })
  ).code;
}
