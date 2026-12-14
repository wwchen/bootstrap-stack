import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { pgSchema, pgTable, text } from "drizzle-orm/pg-core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { contractStatements, pendingStatements } from "../src/schema-changes.ts";
import * as schema from "./fixtures/schema.ts";
import { fakeCli, run } from "./helpers/fake-cli.ts";

const fixtureMigrations = fileURLToPath(new URL("./fixtures/drizzle", import.meta.url));
const templateMigrations = fileURLToPath(new URL("../../../template/drizzle", import.meta.url));
const readPackage = (path: string) =>
  JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8")) as {
    version: string;
    stack?: { requiresDeployed?: string };
  };
/** This package's version, which `stack db:upgrade` names its migration after. */
const dbVersion = readPackage("../package.json").version;
/** The core's package.json, whose `stack.requiresDeployed` copier-update reads. */
const stackPackage = readPackage("../../stack/package.json");

/**
 * The template's contractions, each in the release after the one that stopped using what it drops (`2026-12-03-schema-changes-design.md`). The release that adds one names that earlier release in `stack.requiresDeployed`, so an app deploys it before the drop runs.
 */
const TEMPLATE_CONTRACTIONS: Record<string, { statements: string[]; requiresDeployed: string }> = {
  "0002_stack_drop_rate_limit.sql": {
    statements: ['DROP TABLE "rate_limit" CASCADE;'],
    requiresDeployed: "0.8.0",
  },
};

const extra = pgTable("extra", { id: text("id").primaryKey() });

const dirs: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "schema-changes-"));
  dirs.push(dir);
  return dir;
}
/** An app root whose `drizzle/` is a copy of the fixture migrations. */
function appWithMigrations(): string {
  const root = tempDir();
  cpSync(fixtureMigrations, join(root, "drizzle"), { recursive: true });
  return root;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("pendingStatements", () => {
  it("is empty when the latest snapshot matches the schema", async () => {
    const journal = JSON.parse(
      readFileSync(join(fixtureMigrations, "meta", "_journal.json"), "utf8"),
    ) as { entries: { tag: string }[] };
    expect(journal.entries.at(-1)?.tag).toBe("0001_connection");
    expect(await pendingStatements(schema, fixtureMigrations)).toEqual([]);
  });

  it("gives the CREATE TABLE for a table the migrations do not have", async () => {
    const pending = await pendingStatements({ ...schema, extra }, fixtureMigrations);
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatch(/^CREATE TABLE "extra"/);
  });

  it("counts only tables in the public schema", async () => {
    const other = pgSchema("other").table("elsewhere", { id: text("id").primaryKey() });
    expect(await pendingStatements({ ...schema, other }, fixtureMigrations)).toEqual([]);
  });

  it("treats an absent migrations folder as nothing migrated", async () => {
    const pending = await pendingStatements(schema, join(tempDir(), "drizzle"));
    expect(pending.filter((s) => s.startsWith("CREATE TABLE"))).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^CREATE TABLE "app_user"/),
        expect.stringMatching(/^CREATE TABLE "notes"/),
      ]),
    );
  });

  it("diffs against the snapshot the journal lists last, not the last file", async () => {
    const folder = join(appWithMigrations(), "drizzle");
    const journalPath = join(folder, "meta", "_journal.json");
    const journal = JSON.parse(readFileSync(journalPath, "utf8")) as { entries: unknown[] };
    const dropped = journal.entries.pop() as { tag: string };
    writeFileSync(journalPath, JSON.stringify(journal));
    // The dropped entry's snapshot is still on disk; only the journal says it is not part of the history.
    const migration = readFileSync(join(folder, `${dropped.tag}.sql`), "utf8");
    const expected = migration
      .split("--> statement-breakpoint")
      .map((s) => s.trim())
      .filter(Boolean);
    const pending = await pendingStatements(schema, folder);
    expect(pending.map((s) => s.trim()).sort()).toEqual(expected.sort());
  });

  it("refuses a schema that both drops and adds a column, which only drizzle-kit can ask about", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const notes = pgTable("notes", { id: text("id").primaryKey(), renamed: text("renamed") });
      await expect(pendingStatements({ ...schema, notes }, fixtureMigrations)).rejects.toThrow(
        /rename.*db:generate <name>/,
      );
    } finally {
      quiet.mockRestore();
    }
  });
});

describe("contractStatements", () => {
  const migration = (...statements: string[]) => statements.join("\n--> statement-breakpoint\n");

  it("flags drops, renames and a NOT NULL column without a default", () => {
    const drop = 'DROP TABLE "old" CASCADE;';
    const dropColumn = 'ALTER TABLE "t" DROP COLUMN "c";';
    const dropIndex = 'DROP INDEX "t_c_idx";';
    const dropConstraint = 'ALTER TABLE "t" DROP CONSTRAINT "t_c_fk";';
    const rename = 'ALTER TABLE "t" RENAME COLUMN "a" TO "b";';
    const renameTable = 'ALTER TABLE "t" RENAME TO "u";';
    const notNull = 'ALTER TABLE "t" ADD COLUMN "n" text NOT NULL;';
    expect(
      contractStatements(
        migration(drop, dropColumn, dropIndex, dropConstraint, rename, renameTable, notNull),
      ),
    ).toEqual([drop, dropColumn, dropIndex, dropConstraint, rename, renameTable, notNull]);
  });

  it("passes additive statements", () => {
    const sql = migration(
      'CREATE TABLE "t" (\n\t"id" text PRIMARY KEY NOT NULL\n);',
      'ALTER TABLE "t" ADD COLUMN "nullable" text;',
      `ALTER TABLE "t" ADD COLUMN "defaulted" text DEFAULT 'x' NOT NULL;`,
      'ALTER TABLE "t" ADD COLUMN "drop" text;',
      'CREATE INDEX "t_id_idx" ON "t" USING btree ("id");',
      'ALTER TABLE "t" ALTER COLUMN "c" DROP NOT NULL;',
    );
    expect(contractStatements(sql)).toEqual([]);
  });

  it("flags tightening an existing column", () => {
    const setNotNull = 'ALTER TABLE "t" ALTER COLUMN "c" SET NOT NULL;';
    const setType = 'ALTER TABLE "t" ALTER COLUMN "c" SET DATA TYPE integer;';
    expect(contractStatements(migration(setNotNull, setType))).toEqual([setNotNull, setType]);
  });

  it("flags a constraint or unique index on a table created earlier", () => {
    const fk =
      'ALTER TABLE "note" ADD CONSTRAINT "note_user_id_app_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."app_user"("id") ON DELETE cascade ON UPDATE no action;';
    const unique = 'ALTER TABLE "public"."note" ADD CONSTRAINT "note_body_unique" UNIQUE("body");';
    const check = 'ALTER TABLE "note" ADD CONSTRAINT "note_body_check" CHECK (length("body") > 0);';
    const uniqueIndex = 'CREATE UNIQUE INDEX "note_body_idx" ON "note" USING btree ("body");';
    expect(contractStatements(migration(fk, unique, check, uniqueIndex))).toEqual([
      fk,
      unique,
      check,
      uniqueIndex,
    ]);
  });

  it("passes a new table's constraints and unique indexes, as drizzle-kit emits them", () => {
    const sql = migration(
      'CREATE TABLE "note" (\n\t"id" text PRIMARY KEY NOT NULL,\n\t"user_id" uuid NOT NULL,\n\t"body" text NOT NULL\n);',
      'ALTER TABLE "note" ADD CONSTRAINT "note_user_id_app_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."app_user"("id") ON DELETE cascade ON UPDATE no action;',
      'ALTER TABLE "public"."note" ADD CONSTRAINT "note_body_check" CHECK (length("body") > 0);',
      'CREATE UNIQUE INDEX "note_body_idx" ON "note" USING btree ("body");',
    );
    expect(contractStatements(sql)).toEqual([]);
  });

  it("passes a foreign key on a nullable column the same migration adds", () => {
    const sql = migration(
      'ALTER TABLE "session" ADD COLUMN "acting_user_id" uuid;',
      'ALTER TABLE "session" ADD CONSTRAINT "session_acting_user_id_app_user_id_fk" FOREIGN KEY ("acting_user_id") REFERENCES "public"."app_user"("id") ON DELETE set null ON UPDATE no action;',
    );
    expect(contractStatements(sql)).toEqual([]);
  });

  it("flags a foreign key on an added column the old code's inserts fill", () => {
    const notNull =
      'ALTER TABLE "session" ADD COLUMN "owner_id" uuid DEFAULT \'00000000-0000-0000-0000-000000000000\' NOT NULL;';
    const fk =
      'ALTER TABLE "session" ADD CONSTRAINT "session_owner_id_app_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."app_user"("id") ON DELETE cascade ON UPDATE no action;';
    expect(contractStatements(migration(notNull, fk))).toEqual([fk]);
  });

  it("flags a foreign key on an added nullable column with a default", () => {
    const defaulted =
      'ALTER TABLE "session" ADD COLUMN "owner_id" uuid DEFAULT \'00000000-0000-0000-0000-000000000000\';';
    const fk =
      'ALTER TABLE "session" ADD CONSTRAINT "session_owner_id_app_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."app_user"("id") ON DELETE cascade ON UPDATE no action;';
    expect(contractStatements(migration(defaulted, fk))).toEqual([fk]);
  });

  it("flags a foreign key on a column added to another table", () => {
    const column = 'ALTER TABLE "account" ADD COLUMN "acting_user_id" uuid;';
    const fk =
      'ALTER TABLE "session" ADD CONSTRAINT "session_acting_user_id_app_user_id_fk" FOREIGN KEY ("acting_user_id") REFERENCES "public"."app_user"("id") ON DELETE set null ON UPDATE no action;';
    expect(contractStatements(migration(column, fk))).toEqual([fk]);
  });

  it("flags a composite foreign key with only one column added", () => {
    const column = 'ALTER TABLE "session" ADD COLUMN "acting_user_id" uuid;';
    const fk =
      'ALTER TABLE "session" ADD CONSTRAINT "session_pair_fk" FOREIGN KEY ("acting_user_id","user_id") REFERENCES "public"."pair"("a","b") ON DELETE set null ON UPDATE no action;';
    expect(contractStatements(migration(column, fk))).toEqual([fk]);
  });

  it("flags any other constraint on a column the same migration adds", () => {
    const column = 'ALTER TABLE "session" ADD COLUMN "label" text;';
    const unique = 'ALTER TABLE "session" ADD CONSTRAINT "session_label_unique" UNIQUE("label");';
    expect(contractStatements(migration(column, unique))).toEqual([unique]);
  });

  it("passes every migration drizzle-kit generated for the fixture schema", () => {
    const files = readdirSync(fixtureMigrations).filter((file) => file.endsWith(".sql"));
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      expect(contractStatements(readFileSync(join(fixtureMigrations, file), "utf8")), file).toEqual(
        [],
      );
    }
  });
});

describe("the template's migration history", () => {
  // Apps generated from the template run these migrations while the old deployment still serves: after the first, each one only adds, except a listed contraction.
  it("has no contract statement after the first migration but the listed contractions", () => {
    const later = readdirSync(templateMigrations)
      .filter((file) => file.endsWith(".sql") && !file.startsWith("0000_"))
      .sort();
    for (const file of later) {
      const contracts = contractStatements(readFileSync(join(templateMigrations, file), "utf8"));
      expect(contracts, file).toEqual(TEMPLATE_CONTRACTIONS[file]?.statements ?? []);
    }
  });

  // An app that skips releases takes every migration since its own at once, so the newest contraction's release stays named, whatever was added after it.
  it("names the release to deploy first while any contraction is in the history", () => {
    const newest = readdirSync(templateMigrations)
      .filter((file) => file in TEMPLATE_CONTRACTIONS)
      .sort()
      .at(-1);
    const required =
      newest === undefined ? undefined : TEMPLATE_CONTRACTIONS[newest]?.requiresDeployed;
    expect(stackPackage.stack?.requiresDeployed).toBe(required);
  });
});

/** A fake app: the CLI imports `schemaModule` as its `src/db/schema.ts`, and its `drizzle/` is the fixture migrations. */
function app(schemaModule: Record<string, unknown>) {
  const t = fakeCli();
  t.deps.cwd = appWithMigrations();
  const imported: string[] = [];
  t.deps.importModule = async (specifier) => {
    imported.push(specifier);
    return schemaModule;
  };
  return { ...t, imported };
}

describe("stack db:check", () => {
  it("exits 0 and prints nothing of its own when the migrations match the schema", async () => {
    const t = app(schema);
    expect(await run(["db:check"], t.deps)).toBe(0);
    expect(t.imported).toEqual([`file://${t.deps.cwd}/src/db/schema.ts`]);
    expect([...t.out, ...t.err]).toEqual([]);
  });

  it("exits 1 and prints each pending statement", async () => {
    const t = app({ ...schema, extra });
    expect(await run(["db:check"], t.deps)).toBe(1);
    const printed = t.err.join("\n");
    expect(printed).toMatch(/CREATE TABLE "extra"/);
    expect(printed).toMatch(/pnpm db:generate <name>/);
  });

  it("exits 1 and says to install drizzle-kit when it is missing", async () => {
    vi.doMock("drizzle-kit/api", () => {
      throw Object.assign(new Error("Cannot find package 'drizzle-kit'"), {
        code: "ERR_MODULE_NOT_FOUND",
      });
    });
    try {
      vi.resetModules();
      const { run: fresh } = await import("./helpers/fake-cli.ts");
      const t = app(schema);
      expect(await fresh(["db:check"], t.deps)).toBe(1);
      expect(t.err.join("\n")).toMatch(/install drizzle-kit/i);
    } finally {
      vi.doUnmock("drizzle-kit/api");
      vi.resetModules();
    }
  });
});

describe("stack db:generate", () => {
  it("runs drizzle-kit generate with the name and any flags after it, on the terminal", async () => {
    const t = fakeCli();
    expect(await run(["db:generate", "add_widgets", "--custom"], t.deps)).toBe(0);
    // Inherited, because drizzle-kit asks about renames on the terminal.
    expect(t.calls).toEqual([
      {
        command: "pnpm",
        args: ["exec", "drizzle-kit", "generate", "--name", "add_widgets", "--custom"],
        options: { inherit: true },
      },
    ]);
  });

  it.each([[[]], [["--custom"]], [["Add-Widgets"]], [["add widgets"]]])(
    "refuses %j without a snake_case name, running nothing",
    async (args) => {
      const t = fakeCli();
      expect(await run(["db:generate", ...args], t.deps)).toBe(2);
      expect(t.calls).toEqual([]);
      expect(t.err.join("\n")).toMatch(/usage: stack db:generate <name>/);
    },
  );

  it("refuses a name the stack upgrade's migrations use", async () => {
    const t = fakeCli();
    expect(await run(["db:generate", "stack_0_9_0"], t.deps)).toBe(2);
    expect(t.calls).toEqual([]);
    expect(t.err.join("\n")).toMatch(/stack upgrade's own/);
  });

  it("passes drizzle-kit's exit code through", async () => {
    const t = fakeCli();
    t.deps.exec = async () => ({ stdout: "", code: 3 });
    expect(await run(["db:generate", "add_widgets"], t.deps)).toBe(3);
  });
});

describe("stack db:upgrade", () => {
  const generate = (t: ReturnType<typeof app>) =>
    t.calls.filter((c) => c.args.includes("generate")).map((c) => [c.command, ...c.args]);

  it("generates a migration named for the installed stack version when statements are pending", async () => {
    const t = app({ ...schema, extra });
    expect(await run(["db:upgrade"], t.deps)).toBe(0);
    expect(generate(t)).toEqual([
      [
        "pnpm",
        "exec",
        "drizzle-kit",
        "generate",
        "--name",
        `stack_${dbVersion.replaceAll(".", "_")}`,
      ],
    ]);
  });

  it("runs nothing and prints nothing of its own when the migrations match the schema", async () => {
    const t = app(schema);
    expect(await run(["db:upgrade"], t.deps)).toBe(0);
    expect(t.calls).toEqual([]);
    expect([...t.out, ...t.err]).toEqual([]);
  });

  it("fails when drizzle-kit generate fails", async () => {
    const t = app({ ...schema, extra });
    t.deps.exec = async () => ({ stdout: "", code: 3 });
    expect(await run(["db:upgrade"], t.deps)).toBe(3);
  });
});
