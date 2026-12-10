import { PGlite } from "@electric-sql/pglite";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";

/** An in-memory PGlite migrated from a folder of committed migrations, typed as the node-postgres database the package's queries take. */
export type MemoryDatabase<S extends Record<string, unknown>> = {
  db: NodePgDatabase<S>;
  stop(): Promise<void>;
};

/** The package's table tests run on this: the committed fixture history, migrated into a fresh in-memory database per suite. */
export async function memoryDatabase<S extends Record<string, unknown>>(opts: {
  schema: S;
  migrationsFolder: string;
}): Promise<MemoryDatabase<S>> {
  const client = new PGlite();
  await client.waitReady;
  const db = drizzle(client, { schema: opts.schema });
  await migrate(db, { migrationsFolder: opts.migrationsFolder });
  return { db: db as unknown as NodePgDatabase<S>, stop: () => client.close() };
}
