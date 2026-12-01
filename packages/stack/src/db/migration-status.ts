import { readFile } from "node:fs/promises";
import path from "node:path";
import { sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";

/**
 * Whether the database has every migration in `migrationsFolder` (drizzle-kit's output). For a
 * liveness probe: "unknown" is the honest answer whenever it cannot tell — the journal is
 * unreadable (a deploy that did not bundle `drizzle/`), the folder is empty, the journal table does
 * not exist yet, or the query fails — rather than a confident "current".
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
    ) as { entries?: unknown[] };
    onDisk = journal.entries?.length ?? 0;
  } catch {
    return "unknown";
  }
  if (onDisk === 0) return "unknown";

  try {
    const result = await db.execute<{ count: number }>(
      sql`select count(*)::int as count from drizzle.__drizzle_migrations`,
    );
    const applied = Number(result.rows[0]?.count ?? 0);
    return applied >= onDisk ? "current" : "pending";
  } catch {
    return "unknown";
  }
}
