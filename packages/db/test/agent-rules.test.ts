import { readFileSync } from "node:fs";
import { stackVitestConfig } from "@wwchen/stack/configs/vitest";
import { describe, expect, it } from "vitest";
import { dbEnv } from "../src/env.ts";
import db from "../src/stack.ts";

const text = (file: string) => readFileSync(new URL(`../blocks/${file}`, import.meta.url), "utf8");

describe("the database's blocks", () => {
  it("ships one for each of the four files", () => {
    const files = (db().blocks ?? []).map((b) => b.file);
    expect(files).toEqual(["AGENTS.md", "CLAUDE.md", ".gitignore", ".env.example"]);
  });

  it("names its package as the owner in the files that carry a header", () => {
    for (const file of ["AGENTS.md", "CLAUDE.md"]) {
      expect(text(file)).toContain("Owned by @wwchen/stack-db:");
    }
  });

  it("carries the commands, the two paragraphs and the rules in CLAUDE.md", () => {
    const claude = text("CLAUDE.md");
    for (const line of [
      "stack dev-setup",
      "stack with-neon <command>",
      "stack dev --pglite",
      "stack run <script> [args]",
      "pnpm db:generate <name>",
      "pnpm db:migrate",
      "stack neon seed",
      "stack neon reset-preview",
      "**Local dev runs on a Neon dev branch**",
      "**One connection on PGlite.**",
      "Database rules",
      "Local tooling refuses the production database unless explicitly opted in.",
      "Other people's data stays out of dev and previews.",
      "`NEON_PROJECT_ID`",
      "Never edit a generated migration by hand.",
      "`src/db/**` and `db/seed.ts`",
    ]) {
      expect(claude, line).toContain(line);
    }
  });

  it("carries the commands and the rules in AGENTS.md", () => {
    const agents = text("AGENTS.md");
    for (const line of [
      "stack dev-setup",
      "stack dev --pglite",
      "pnpm db:migrate",
      "pnpm exec stack neon seed",
      "Never edit a generated migration by hand.",
      "`src/db/**`, `db/seed.ts`",
    ]) {
      expect(agents, line).toContain(line);
    }
  });

  it("carries the database's variables in .env.example", () => {
    const lines = text("env.example").split("\n");
    for (const name of [
      "DATABASE_URL",
      "DATABASE_URL_UNPOOLED",
      "PRODUCTION_DATABASE_HOST",
      "ALLOW_REMOTE_DATABASE",
      "ENV_FILE",
    ]) {
      expect(lines, name).toContain(`${name}=`);
    }
  });

  it("ignores the local database's state, and no line can match .env.example", () => {
    const lines = text("gitignore").split("\n");
    for (const entry of [".neon", ".pglite/", ".pglite.lock", ".local-db/"]) {
      expect(lines, entry).toContain(entry);
    }
    expect(lines.filter((l) => /^\.env/.test(l))).toEqual([]);
  });
});

describe("the database's test isolation", () => {
  it("gives a preset built with its fragment a closed-port DATABASE_URL and a blank DATABASE_URL_UNPOOLED", () => {
    const { test } = stackVitestConfig({}, { fragments: [dbEnv] });
    expect(test?.env?.DATABASE_URL).toBe("postgres://unused:unused@127.0.0.1:1/unused");
    expect(test?.env?.DATABASE_URL_UNPOOLED).toBe("");
  });
});
