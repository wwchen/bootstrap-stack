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
 * The SQL `drizzle-kit generate` would write for `schema` (the app's `src/db/schema.ts` exports) against the latest migration in `migrationsFolder`: empty when the migrations are current. Only tables in `public` count, as in the template's drizzle config. Assumes that config sets no `casing` (the template's does not): with one, the names here would differ from what `generate` writes.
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
        "the schema both drops and adds a table or column, and only a person can say whether it is a rename: run `pnpm db:generate <name>` in a terminal.",
        { cause: error },
      );
    }
    throw error;
  }
}

/** Quoted identifiers and string literals, blanked so a name or value never reads as a keyword. */
const QUOTED = /"(?:[^"]|"")*"|'(?:[^']|'')*'/g;

/** A table name as drizzle-kit writes it: `"t"` or `"schema"."t"`, quoted or bare. */
const NAME = String.raw`(?:"(?:[^"]|"")*"|\w+)`;
const TABLE = String.raw`(${NAME}(?:\s*\.\s*${NAME})?)`;
const CREATE_TABLE = new RegExp(
  String.raw`^CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?${TABLE}`,
  "i",
);
const ADD_CONSTRAINT = new RegExp(
  String.raw`^ALTER\s+TABLE\s+(?:ONLY\s+)?${TABLE}\s+ADD\s+CONSTRAINT\b`,
  "i",
);
const ADD_COLUMN = new RegExp(
  String.raw`^ALTER\s+TABLE\s+(?:ONLY\s+)?${TABLE}\s+ADD\s+COLUMN\s+(?:IF\s+NOT\s+EXISTS\s+)?(${NAME})`,
  "i",
);
const FOREIGN_KEY = /\bFOREIGN\s+KEY\s*\(([^)]*)\)/i;
const UNIQUE_INDEX = new RegExp(
  String.raw`^CREATE\s+UNIQUE\s+INDEX\b[\s\S]*?\bON\s+(?:ONLY\s+)?${TABLE}`,
  "i",
);

/** A column name, unquoted. */
function columnKey(name: string): string {
  return name.trim().replace(/^"|"$/g, "").replaceAll('""', '"');
}

/** One spelling per table: unquoted, and without the default `public.` schema. */
function tableKey(name: string): string {
  const parts = name
    .split(/\s*\.\s*/)
    .map((part) => part.replace(/^"|"$/g, "").replaceAll('""', '"'));
  if (parts.length === 2 && parts[0] === "public") parts.shift();
  return parts.join(".");
}

/**
 * The statements in a drizzle-kit migration that an old deployment cannot survive. The old deployment keeps serving while the build migrates, so a migration may only add what the old code ignores. Flagged:
 * - each `DROP` (a table, column, index, constraint, default…), except `DROP NOT NULL`, which only loosens a column;
 * - each `RENAME`;
 * - `ADD COLUMN … NOT NULL` without a default: the old code's inserts leave it empty;
 * - `SET NOT NULL` and `SET DATA TYPE` on an existing column: the old code's writes may no longer fit;
 * - `ADD CONSTRAINT` (any kind) and `CREATE UNIQUE INDEX` on a table the same migration did not create: they can reject the old code's inserts. drizzle-kit writes a new table's foreign keys as separate `ADD CONSTRAINT` statements, and those pass. So does a foreign key whose columns the same migration adds, nullable and without a default: the old code's inserts leave them null, which a foreign key accepts.
 */
export function contractStatements(sql: string): string[] {
  const statements = sql
    .split("--> statement-breakpoint")
    .map((statement) => statement.trim())
    .filter(Boolean);
  const created = new Set(
    statements.flatMap((statement) => {
      const name = CREATE_TABLE.exec(statement)?.[1];
      return name ? [tableKey(name)] : [];
    }),
  );
  // `table.column` for each column the migration adds that the old code's inserts leave null.
  const addedNullable = new Set(
    statements.flatMap((statement) => {
      const added = ADD_COLUMN.exec(statement);
      const code = statement.replace(QUOTED, '""');
      // A default fills the column on the old code's inserts, so only a column with neither stays null.
      if (!added || /\b(NOT\s+NULL|DEFAULT|GENERATED|SERIAL|SMALLSERIAL|BIGSERIAL)\b/i.test(code))
        return [];
      return [`${tableKey(added[1] as string)}.${columnKey(added[2] as string)}`];
    }),
  );
  const onAddedNullable = (table: string, statement: string) => {
    const columns = FOREIGN_KEY.exec(statement)?.[1]?.split(",") ?? [];
    return (
      columns.length > 0 &&
      columns.every((column) => addedNullable.has(`${tableKey(table)}.${columnKey(column)}`))
    );
  };
  return statements.filter((statement) => {
    const code = statement.replace(QUOTED, '""');
    if (/\bDROP\b(?!\s+NOT\s+NULL\b)/i.test(code)) return true;
    if (/\bRENAME\b/i.test(code)) return true;
    if (/\bSET\s+(NOT\s+NULL|DATA\s+TYPE)\b/i.test(code)) return true;
    const constrained = (ADD_CONSTRAINT.exec(statement) ?? UNIQUE_INDEX.exec(statement))?.[1];
    if (
      constrained !== undefined &&
      !created.has(tableKey(constrained)) &&
      !(ADD_CONSTRAINT.test(statement) && onAddedNullable(constrained, statement))
    )
      return true;
    return (
      /\bADD\s+COLUMN\b/i.test(code) &&
      /\bNOT\s+NULL\b/i.test(code) &&
      !/\b(DEFAULT|GENERATED|SERIAL|SMALLSERIAL|BIGSERIAL)\b/i.test(code)
    );
  });
}
