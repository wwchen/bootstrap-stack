import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { generateDrizzleJson, generateMigration } from "drizzle-kit/api";
import { describe, expect, it } from "vitest";
import { contractStatements } from "../../db/src/schema-changes.ts";
import * as schema from "./fixtures/schema.ts";

const history = fileURLToPath(new URL("./fixtures/drizzle", import.meta.url));

/** The snapshot of the migration the history's journal lists last. */
function latestSnapshot(): Parameters<typeof generateMigration>[0] {
  const journal = JSON.parse(readFileSync(join(history, "meta", "_journal.json"), "utf8")) as {
    entries: { tag: string }[];
  };
  const last = journal.entries.at(-1) as { tag: string };
  const file = join(history, "meta", `${last.tag.split("_")[0]}_snapshot.json`);
  return JSON.parse(readFileSync(file, "utf8"));
}

// An app that re-exports `connectionTable` has applied this history: a change to the table that is not a new migration, or that is not additive, breaks apps already running it.
describe("connectionTable's migration history", () => {
  it("connectionTable generates no migration against its history", async () => {
    const current = generateDrizzleJson(schema, undefined, ["public"]);
    expect(await generateMigration(latestSnapshot(), current)).toEqual([]);
  });

  it("its history is additive", () => {
    const files = readdirSync(history).filter((name) => name.endsWith(".sql"));
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      expect([file, contractStatements(readFileSync(join(history, file), "utf8"))]).toEqual([
        file,
        [],
      ]);
    }
  });
});
