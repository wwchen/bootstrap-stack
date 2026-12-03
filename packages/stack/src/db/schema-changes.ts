import { readFile } from "node:fs/promises";
import { join } from "node:path";

type DrizzleKitApi = typeof import("drizzle-kit/api");
type Snapshot = Parameters<DrizzleKitApi["generateMigration"]>[0];

/** The schemas an app's migrations cover: the template's `schemaFilter`. */
const SCHEMA_FILTER = ["public"];

/** drizzle-kit is an optional peer: only drift detection loads it, so an app without it can still use the rest of the stack. */
async function loadDrizzleKit(): Promise<DrizzleKitApi> {
  try {
    return await import("drizzle-kit/api");
  } catch (error) {
    throw new Error(
      "drizzle-kit could not be loaded: install drizzle-kit 0.31.11 as a devDependency of the app and run `pnpm install`.",
      { cause: error },
    );
  }
}

/** The snapshot of the migration the journal lists last (drizzle-kit names it by the tag's prefix), or undefined when nothing has been generated. */
async function latestSnapshot(migrationsFolder: string): Promise<Snapshot | undefined> {
  let journal: { entries?: { tag: string }[] };
  try {
    journal = JSON.parse(await readFile(join(migrationsFolder, "meta", "_journal.json"), "utf8"));
  } catch (error) {
    if ((error as { code?: string }).code === "ENOENT") return undefined;
    throw error;
  }
  const last = journal.entries?.at(-1);
  if (!last) return undefined;
  const file = join(migrationsFolder, "meta", `${last.tag.split("_")[0]}_snapshot.json`);
  return JSON.parse(await readFile(file, "utf8")) as Snapshot;
}

/**
 * The SQL `drizzle-kit generate` would write for `schema` (the app's `src/db/schema.ts` exports) against the latest migration in `migrationsFolder`: empty when the migrations are current. Only tables in `public` count, as in the template's drizzle config.
 */
export async function pendingStatements(
  schema: Record<string, unknown>,
  migrationsFolder: string,
): Promise<string[]> {
  const kit = await loadDrizzleKit();
  const current = kit.generateDrizzleJson(schema, undefined, SCHEMA_FILTER);
  const previous =
    (await latestSnapshot(migrationsFolder)) ??
    kit.generateDrizzleJson({}, undefined, SCHEMA_FILTER);
  try {
    return await kit.generateMigration(previous, current);
  } catch (error) {
    // drizzle-kit asks whether a dropped and an added table or column are a rename, and cannot ask without a terminal.
    if (error instanceof Error && /Interactive prompts require a TTY/.test(error.message)) {
      throw new Error(
        "the schema both drops and adds a table or column, and only a person can say whether it is a rename: run `drizzle-kit generate` in a terminal.",
        { cause: error },
      );
    }
    throw error;
  }
}

/** Quoted identifiers and string literals, blanked so a name or value never reads as a keyword. */
const QUOTED = /"(?:[^"]|"")*"|'(?:[^']|'')*'/g;

/**
 * The statements in a drizzle-kit migration that are not additive: each `DROP` (a table, column, index, constraint, default…), each `RENAME`, and each `ADD COLUMN … NOT NULL` without a default. The old deployment keeps serving while the build migrates, so any of these can break it. `DROP NOT NULL` only relaxes a column, so it passes.
 */
export function contractStatements(sql: string): string[] {
  return sql
    .split("--> statement-breakpoint")
    .map((statement) => statement.trim())
    .filter((statement) => {
      const code = statement.replace(QUOTED, '""');
      if (/\bDROP\b(?!\s+NOT\s+NULL\b)/i.test(code)) return true;
      if (/\bRENAME\b/i.test(code)) return true;
      return (
        /\bADD\s+COLUMN\b/i.test(code) &&
        /\bNOT\s+NULL\b/i.test(code) &&
        !/\b(DEFAULT|GENERATED|SERIAL|SMALLSERIAL|BIGSERIAL)\b/i.test(code)
      );
    });
}
