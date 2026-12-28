import { readFile } from "node:fs/promises";
import path from "node:path";
import { sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";

/**
 * Whether the database has every migration in `migrationsFolder` (drizzle-kit's output). For a liveness probe: "unknown" is the honest answer whenever it cannot tell — the journal is unreadable (a deploy that did not bundle `drizzle/`), the journal lists no `entries`, or the query fails for a reason other than a missing journal table (never migrated: "pending") — rather than a confident "current". A journal whose `entries` is empty is an app with no migrations: "current", without asking the database.
 */
export async function migrationStatus(
  // biome-ignore lint/suspicious/noExplicitAny: any schema
  db: NodePgDatabase<any>,
  migrationsFolder: string,
): Promise<"current" | "pending" | "unknown"> {
  let onDisk: number;
  try {
    const journal = JSON.parse(
      await readFile(path.join(migrationsFolder, "meta", "_journal.json"), "utf8"),
    ) as { entries?: unknown };
    if (!Array.isArray(journal.entries)) return "unknown";
    onDisk = journal.entries.length;
  } catch {
    return "unknown";
  }
  if (onDisk === 0) return "current";

  try {
    const result = await db.execute<{ count: number }>(
      sql`select count(*)::int as count from drizzle.__drizzle_migrations`,
    );
    const applied = Number(result.rows[0]?.count ?? 0);
    return applied >= onDisk ? "current" : "pending";
  } catch (error) {
    // No journal table yet: nothing has ever been migrated. Any other failure is not an answer.
    return undefinedTable(error) ? "pending" : "unknown";
  }
}

// Postgres 42P01 (undefined_table); drizzle wraps the driver error as `cause`.
function undefinedTable(error: unknown): boolean {
  for (let e = error as { code?: string; cause?: unknown } | undefined; e; ) {
    if (e.code === "42P01") return true;
    e = e.cause as typeof e;
  }
  return false;
}
