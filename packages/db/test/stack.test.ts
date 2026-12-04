import { cpSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { CommandContext } from "@wwchen/stack";
import { pgTable, text } from "drizzle-orm/pg-core";
import { afterEach, describe, expect, it } from "vitest";
import db from "../src/stack.ts";
import * as schema from "./fixtures/schema.ts";

const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
  name: string;
  files: string[];
};

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A command's context in an app whose `drizzle/` is the fixture migrations and whose `src/db/schema.ts` is `schemaModule`. */
function app(schemaModule: Record<string, unknown>): CommandContext {
  const cwd = mkdtempSync(join(tmpdir(), "stack-db-"));
  dirs.push(cwd);
  cpSync(fileURLToPath(new URL("./fixtures/drizzle", import.meta.url)), join(cwd, "drizzle"), {
    recursive: true,
  });
  return {
    cwd,
    env: {},
    exec: async () => ({ stdout: "", code: 0 }),
    log: () => {},
    error: () => {},
    importApp: async () => schemaModule,
    packages: [],
  };
}

describe("the database's default export", () => {
  it("is a factory that takes no settings, and builds the package named as its package.json", () => {
    expect(db).toBeTypeOf("function");
    expect(db.length).toBe(0);
    expect(db().name).toBe(pkg.name);
  });

  it("owns the agent rules for the database, shipped under files/", () => {
    const files = db().files ?? [];
    expect(files.map((f) => f.path)).toEqual([".claude/rules/stack-database.md"]);
    for (const { path, source } of files) {
      expect(fileURLToPath(source)).toBe(
        fileURLToPath(new URL(`../files/${path}`, import.meta.url)),
      );
      expect(readFileSync(source, "utf8")).toContain(
        "Owned by @wwchen/stack-db: `stack sync` writes this file.",
      );
    }
    expect(pkg.files).toContain("files");
  });

  it("gives the Neon branch and migration commands, the migrate step and the doctor's checks", () => {
    const built = db();
    expect(Object.keys(built.commands ?? {}).sort()).toEqual([
      "db:check",
      "db:generate",
      "db:upgrade",
      "dev",
      "dev-setup",
      "neon",
      "run",
      "with-neon",
    ]);
    expect(built.buildSteps?.map((s) => s.name)).toEqual(["migrate"]);
    expect(built.doctorChecks).toHaveLength(1);
  });

  it("gives its env fragment, its health check and the migrations it traces into the health route", () => {
    expect(db().runtime).toEqual({
      env: { from: "@wwchen/stack-db/env", name: "dbEnv" },
      health: { from: "@wwchen/stack-db/health", name: "databaseCheck" },
      tracing: { "/api/health": ["./drizzle/**"] },
    });
    const exports = Object.keys(
      (
        JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
          exports: Record<string, unknown>;
        }
      ).exports,
    );
    expect(exports).toEqual(expect.arrayContaining(["./env", "./health"]));
  });

  describe("stack check's db:check", () => {
    const check = () => {
      const found = db().checks?.find((c) => c.name === "db:check");
      if (!found) throw new Error("no db:check check");
      return found;
    };

    it("passes when drizzle/ has a migration for every schema change", async () => {
      await expect(check().run(app(schema))).resolves.toBeUndefined();
    });

    it("throws with each pending statement and the fix", async () => {
      const extra = pgTable("extra", { id: text("id").primaryKey() });
      const error = await check()
        .run(app({ ...schema, extra }))
        .then(
          () => undefined,
          (e: Error) => e.message,
        );
      expect(error).toMatch(/CREATE TABLE "extra"/);
      expect(error).toMatch(/pnpm db:generate <name>/);
    });
  });
});
