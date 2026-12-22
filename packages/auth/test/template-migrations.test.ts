import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { generateDrizzleJson, generateMigration } from "drizzle-kit/api";
import { describe, expect, it } from "vitest";
import { authTables } from "../src/better-auth/tables.ts";

const templateMigrations = fileURLToPath(new URL("../../../template/drizzle", import.meta.url));

/** The snapshot of the migration the template's journal lists last. */
function latestSnapshot(): Parameters<typeof generateMigration>[0] {
  const journal = JSON.parse(
    readFileSync(join(templateMigrations, "meta", "_journal.json"), "utf8"),
  ) as { entries: { tag: string }[] };
  const last = journal.entries.at(-1) as { tag: string };
  const file = join(templateMigrations, "meta", `${last.tag.split("_")[0]}_snapshot.json`);
  return JSON.parse(readFileSync(file, "utf8"));
}

// A new app's `drizzle/` is the template's, so `stack db:check` passes on it from the start: what drizzle-kit would generate for the tables an invite-only app exports, against the template's history, is nothing. `sign_up_limit` is left out: only an app that opens sign-up exports it.
describe("the template's migration history", () => {
  it("has a migration for every table an invite-only app exports", async () => {
    const { signUpLimit: _signUpLimit, ...inviteOnly } = authTables();
    const current = generateDrizzleJson(inviteOnly, undefined, ["public"]);
    expect(await generateMigration(latestSnapshot(), current)).toEqual([]);
  });
});
