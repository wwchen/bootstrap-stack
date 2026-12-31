import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { dbCli, linkedNeonProject } from "../src/cli/context.ts";
import { resetPreview } from "../src/cli/neon.ts";
import { fakeCli, hostOf, neonCalls, run, urlOf } from "./helpers/fake-cli.ts";

// R31: a dev branch is never one of the shared branches or production, under either name. The project here calls production `main`, and also has a non-default branch named `production`.
const NOT_DEV = ["seed", "seed-next", "preview", "production", "main"];
const sharedProject = (name: string) =>
  fakeCli({
    branches: ["main", "seed", "preview", "production"],
    defaultBranch: "main",
    env: { NEON_DEV_BRANCH: name },
  });

describe("dev branch names", () => {
  it.each(NOT_DEV)("with-neon refuses NEON_DEV_BRANCH=%s", async (name) => {
    const t = sharedProject(name);
    expect(await run(["with-neon", "echo"], t.deps)).not.toBe(0);
    expect(t.err.join("\n")).toContain(`${name} is`);
    expect(t.calls.some((c) => c.command === "echo")).toBe(false);
  });

  it.each(NOT_DEV)(
    "dev-setup refuses NEON_DEV_BRANCH=%s, creating and migrating nothing",
    async (name) => {
      const t = sharedProject(name);
      expect(await run(["dev-setup"], t.deps)).not.toBe(0);
      expect(t.err.join("\n")).toContain(`${name} is`);
      expect(neonCalls(t.calls).some((a) => a[1] === "create")).toBe(false);
      expect(t.calls.some((c) => c.args.includes("migrate"))).toBe(false);
    },
  );
});

describe("stack with-neon", () => {
  it("needs NEON_PROJECT_ID and names it", async () => {
    const t = fakeCli({ env: { NEON_PROJECT_ID: undefined } });
    expect(await run(["with-neon", "echo"], t.deps)).not.toBe(0);
    expect(t.err.join("\n")).toContain("NEON_PROJECT_ID");
    expect(t.calls).toEqual([]);
  });

  it("injects the dev branch's URLs and production's host, never production's URL", async () => {
    const t = fakeCli({ branches: ["production", "dev/wc"] });
    expect(await run(["with-neon", "pnpm", "dev"], t.deps)).toBe(0);
    const child = t.calls.at(-1);
    expect(child?.command).toBe("pnpm");
    expect(child?.args).toEqual(["dev"]);
    expect(child?.options?.inherit).toBe(true);
    expect(child?.options?.env).toMatchObject({
      DATABASE_URL: expect.stringContaining(hostOf("dev/wc", true)),
      DATABASE_URL_UNPOOLED: expect.stringContaining(hostOf("dev/wc", false)),
      PRODUCTION_DATABASE_HOST: hostOf("production", false),
    });
    expect(child?.options?.env?.DATABASE_URL).not.toContain("production");
  });

  it("takes production's host from the default branch, whatever it is named", async () => {
    const t = fakeCli({ branches: ["main", "dev/wc"], defaultBranch: "main" });
    expect(await run(["with-neon", "pnpm", "dev"], t.deps)).toBe(0);
    expect(t.calls.at(-1)?.options?.env?.PRODUCTION_DATABASE_HOST).toBe(hostOf("main", false));
  });

  it("refuses a default branch named main", async () => {
    const t = fakeCli({ defaultBranch: "main", env: { NEON_DEV_BRANCH: "main" } });
    expect(await run(["with-neon", "echo"], t.deps)).not.toBe(0);
    expect(t.err.join("\n")).toContain("main is production");
    expect(t.calls.some((c) => c.command === "echo")).toBe(false);
  });

  it("refuses a branch that is the default", async () => {
    const t = fakeCli({ env: { NEON_DEV_BRANCH: "production" } });
    expect(await run(["with-neon", "echo"], t.deps)).not.toBe(0);
    expect(t.err.join("\n")).toContain("production");
    expect(t.calls.some((c) => c.command === "echo")).toBe(false);
  });

  it("points at dev-setup when the branch is missing", async () => {
    const t = fakeCli();
    expect(await run(["with-neon", "echo"], t.deps)).not.toBe(0);
    expect(t.err.join("\n")).toContain("stack dev-setup");
  });

  it("stands aside when DATABASE_URL or ENV_FILE is already set", async () => {
    for (const env of [
      { DATABASE_URL: "postgres://u:p@127.0.0.1/db" },
      { ENV_FILE: ".env.production-admin" },
    ]) {
      const t = fakeCli({ env });
      expect(await run(["with-neon", "pnpm", "dev"], t.deps)).toBe(0);
      expect(t.calls).toHaveLength(1);
      expect(t.calls[0]?.options?.env).toMatchObject(env);
    }
  });

  it("needs a command", async () => {
    const t = fakeCli();
    expect(await run(["with-neon"], t.deps)).toBe(2);
  });
});

describe("the folder's Neon project", () => {
  const folders: string[] = [];
  afterEach(() => {
    for (const cwd of folders.splice(0)) rmSync(cwd, { recursive: true, force: true });
  });

  /** A project on the fake Neon CLI, run from a folder whose `.neon` holds `link`; no file without one. */
  const inFolder = (link: object | undefined, opts: Parameters<typeof fakeCli>[0] = {}) => {
    const t = fakeCli({ branches: ["production", "seed", "dev/wc"], ...opts });
    const cwd = mkdtempSync(join(tmpdir(), "neon-link-"));
    folders.push(cwd);
    if (link) writeFileSync(join(cwd, ".neon"), JSON.stringify(link));
    t.deps.cwd = cwd;
    return t;
  };
  const LINK = { projectId: "proj-linked", orgId: "org-1" };
  const projectsAsked = (calls: string[][]) => [
    ...new Set(calls.map((args) => args[args.indexOf("--project-id") + 1])),
  ];

  it("runs against .neon's project ahead of NEON_PROJECT_ID", async () => {
    const t = inFolder(LINK);
    expect(await run(["with-neon", "pnpm", "dev"], t.deps)).toBe(0);
    expect(neonCalls(t.calls).length).toBeGreaterThan(1);
    expect(projectsAsked(neonCalls(t.calls))).toEqual(["proj-linked"]);
    expect(t.err).toEqual([
      "[neon] proj-linked, from .neon; NEON_PROJECT_ID names another project",
      "[neon] dev/wc",
    ]);
  });

  it("says nothing when they agree or only one is there", async () => {
    for (const [link, variable] of [
      [LINK, "proj-linked"],
      [LINK, undefined],
      [undefined, "proj-linked"],
      [{ orgId: "org-1" }, "proj-linked"],
    ] as const) {
      const t = inFolder(link, { env: { NEON_PROJECT_ID: variable } });
      expect(await run(["with-neon", "pnpm", "dev"], t.deps)).toBe(0);
      expect(projectsAsked(neonCalls(t.calls))).toEqual(["proj-linked"]);
      expect(t.err).toEqual(["[neon] dev/wc"]);
    }
  });

  it.each([["seed"], ["reset-preview", "--set-vercel"]])(
    "neon seed and neon reset-preview stop when they differ (%s)",
    async (...args) => {
      const t = inFolder(LINK);
      expect(await run(["neon", ...args], t.deps)).toBe(1);
      expect(t.err).toEqual([
        ".neon names proj-linked and NEON_PROJECT_ID names proj-1. This deletes branches, so it will not guess: unset NEON_PROJECT_ID, or remove .neon.",
      ]);
      expect(t.calls).toEqual([]);
    },
  );

  it("takes an overriding neonProject over both, saying nothing, even to delete branches", async () => {
    const t = inFolder(LINK);
    const cli = dbCli(
      { ...t.deps, ask: async () => undefined, importApp: async () => ({}), packages: [] },
      { neonProject: () => "proj-chosen", username: "wc" },
    );
    expect(await resetPreview(cli)).toBe(0);
    expect(projectsAsked(neonCalls(t.calls))).toEqual(["proj-chosen"]);
    expect(t.err.join("\n")).not.toContain("NEON_PROJECT_ID");
  });

  // A bare `neon link` would pin production's branch, and write production's URLs to an env file.
  it("says how to name the project when nothing does", async () => {
    const t = inFolder(undefined, { env: { NEON_PROJECT_ID: undefined } });
    expect(await run(["with-neon", "echo"], t.deps)).toBe(1);
    expect(t.err).toEqual([
      'This folder names no Neon project: write .neon with {"projectId": "<id>"}, or set NEON_PROJECT_ID. The id is in the Neon console, under Project settings.',
    ]);
    expect(t.calls).toEqual([]);
  });

  it("reads .neon's project and organization, and refuses a file that is not JSON", () => {
    const linked = inFolder(LINK);
    expect(linkedNeonProject(linked.deps.cwd)).toEqual(LINK);
    const bare = inFolder({ projectId: "proj-linked" });
    expect(linkedNeonProject(bare.deps.cwd)).toStrictEqual({ projectId: "proj-linked" });
    writeFileSync(join(bare.deps.cwd, ".neon"), "not json");
    expect(() => linkedNeonProject(bare.deps.cwd)).toThrow(
      `${join(bare.deps.cwd, ".neon")} is not valid JSON.`,
    );
  });
});

describe("stack dev-setup", () => {
  it("creates dev/<user> from seed, not production, then migrates it", async () => {
    const t = fakeCli({ branches: ["production", "seed"] });
    expect(await run(["dev-setup"], t.deps)).toBe(0);
    const create = neonCalls(t.calls).find((a) => a[1] === "create");
    expect(create).toEqual(expect.arrayContaining(["--name", "dev/wc", "--parent", "seed"]));
    expect(create).not.toContain("production");
    const migrate = t.calls.at(-1);
    expect([migrate?.command, ...(migrate?.args ?? [])]).toEqual([
      "pnpm",
      "exec",
      "drizzle-kit",
      "migrate",
    ]);
    expect(migrate?.options?.env?.DATABASE_URL_UNPOOLED).toContain(hostOf("dev/wc", false));
  });

  it("leaves an existing dev branch alone", async () => {
    const t = fakeCli({ branches: ["production", "seed", "dev/wc"] });
    expect(await run(["dev-setup"], t.deps)).toBe(0);
    expect(neonCalls(t.calls).some((a) => a[1] === "create")).toBe(false);
  });

  it("asks for `stack neon seed` when there is no seed branch", async () => {
    const t = fakeCli();
    expect(await run(["dev-setup"], t.deps)).not.toBe(0);
    expect(t.err.join("\n")).toContain("stack neon seed");
  });

  it("arms the guard with the default branch's host when it is named main", async () => {
    const t = fakeCli({ branches: ["main", "seed"], defaultBranch: "main" });
    expect(await run(["dev-setup"], t.deps)).toBe(0);
    expect(t.calls.at(-1)?.options?.env?.PRODUCTION_DATABASE_HOST).toBe(hostOf("main", false));
  });

  it("refuses to use production as the dev branch", async () => {
    const t = fakeCli({ branches: ["production", "seed"], env: { NEON_DEV_BRANCH: "production" } });
    expect(await run(["dev-setup"], t.deps)).not.toBe(0);
  });
});

describe("stack neon seed", () => {
  const seedDeps = (t: ReturnType<typeof fakeCli>, seeded: unknown[] = []) => {
    t.deps.importModule = async (specifier) =>
      specifier.endsWith("db/seed.ts")
        ? { default: async (db: unknown) => void seeded.push(db) }
        : { db: "the-db" };
  };
  const names = (t: ReturnType<typeof fakeCli>) => t.branches.map((b) => b.name);
  const migrated = (t: ReturnType<typeof fakeCli>) =>
    t.calls.some((c) => c.args.join(" ") === "exec drizzle-kit migrate");

  it("builds seed-next schema-only from production, migrates, seeds, then names it seed", async () => {
    const t = fakeCli({ branches: ["production"] });
    const seeded: unknown[] = [];
    seedDeps(t, seeded);
    expect(await run(["neon", "seed"], t.deps)).toBe(0);
    const create = neonCalls(t.calls).find((a) => a[1] === "create");
    expect(create).toEqual(
      expect.arrayContaining(["--name", "seed-next", "--parent", "production", "--schema-only"]),
    );
    expect(t.statements).toEqual([
      expect.stringContaining("FROM pg_class"),
      "SELECT nspname FROM pg_namespace",
      'DROP SCHEMA "public", "drizzle" CASCADE',
      "SELECT lo_unlink(oid) FROM pg_largeobject_metadata",
      "CREATE SCHEMA public",
      "GRANT USAGE ON SCHEMA public TO PUBLIC",
    ]);
    expect(t.deps.env.DATABASE_URL).toContain(hostOf("seed-next", true));
    expect(seeded).toEqual(["the-db"]);
    expect(names(t)).toEqual(["production", "seed"]);
  });

  // Neon names a new project's default branch `main`; production is the default, not a name.
  it("seeds from the default branch when it is named main", async () => {
    const t = fakeCli({ branches: ["main"], defaultBranch: "main" });
    const seeded: unknown[] = [];
    seedDeps(t, seeded);
    expect(await run(["neon", "seed"], t.deps)).toBe(0);
    const create = neonCalls(t.calls).find((a) => a[1] === "create");
    expect(create).toEqual(
      expect.arrayContaining(["--name", "seed-next", "--parent", "main", "--schema-only"]),
    );
    expect(t.deps.env.PRODUCTION_DATABASE_HOST).toBe(hostOf("main", false));
    expect(seeded).toEqual(["the-db"]);
    expect(names(t)).toEqual(["main", "seed"]);
  });

  it("replaces an existing seed that has no children", async () => {
    const t = fakeCli({ branches: ["production", "seed"], parents: { seed: "production" } });
    seedDeps(t);
    expect(await run(["neon", "seed"], t.deps)).toBe(0);
    const verbs = neonCalls(t.calls)
      .map((a) => a[1])
      .filter((v) => v === "delete" || v === "create" || v === "rename");
    expect(verbs).toEqual(["create", "delete", "rename"]);
    expect(names(t)).toEqual(["production", "seed"]);
    expect(t.branches.find((b) => b.name === "seed")?.id).not.toBe("br-1");
  });

  it("refuses up front when seed has child branches, listing them and changing nothing", async () => {
    const t = fakeCli({
      branches: ["production", "seed", "dev/wc", "preview"],
      parents: { seed: "production", "dev/wc": "seed", preview: "seed" },
    });
    seedDeps(t);
    expect(await run(["neon", "seed"], t.deps)).not.toBe(0);
    const message = t.err.join("\n");
    expect(message).toContain("dev/wc");
    expect(message).toContain("preview");
    expect(message).toContain("neon branches delete");
    expect(neonCalls(t.calls).map((a) => a[1])).toEqual(["list"]);
    expect(names(t)).toEqual(["production", "seed", "dev/wc", "preview"]);
  });

  it("falls back to a full copy and empties it the same way", async () => {
    const t = fakeCli({ branches: ["production"], failSchemaOnly: true });
    seedDeps(t);
    expect(await run(["neon", "seed"], t.deps)).toBe(0);
    const creates = neonCalls(t.calls).filter((a) => a[1] === "create");
    expect(creates).toHaveLength(2);
    expect(creates[1]).not.toContain("--schema-only");
    expect(t.statements[2]).toBe('DROP SCHEMA "public", "drizzle" CASCADE');
    expect(t.sqlUrls).toHaveLength(6);
    for (const url of t.sqlUrls) expect(url).toContain(hostOf("seed-next", false));
    expect(names(t)).toEqual(["production", "seed"]);
  });

  // A schema-only branch still carries drizzle's journal (DDL and rows travel together for it), and a full copy carries everything; either way migrate must start from nothing, or 0000 fails with "relation already exists" on any production that has been migrated.
  it("drops every non-system schema (rows and all), then migrates from empty", async () => {
    for (const failSchemaOnly of [false, true]) {
      const t = fakeCli({
        branches: ["production"],
        failSchemaOnly,
        schemas: {
          pg_catalog: ["pg_class"],
          pg_toast: [],
          information_schema: ["tables"],
          public: ["app_user", "session", "places"],
          drizzle: ["__drizzle_migrations"],
          neon_auth: ["users_sync"],
          'odd"name': ["t"],
          auth: [],
          pgrst: [],
        },
      });
      seedDeps(t);
      expect(await run(["neon", "seed"], t.deps)).toBe(0);
      expect(t.statements).toContain(
        'DROP SCHEMA "public", "drizzle", "neon_auth", "odd""name" CASCADE',
      );
      expect(t.schemasAtMigrate()).toEqual({
        pg_catalog: ["pg_class"],
        pg_toast: [],
        information_schema: ["tables"],
        auth: [],
        pgrst: [],
        public: [],
      });
      expect(migrated(t)).toBe(true);
    }
  });

  it("refuses, and deletes seed-next, when a kept Neon schema holds a table", async () => {
    const t = fakeCli({
      branches: ["production", "seed"],
      parents: { seed: "production" },
      failSchemaOnly: true,
      schemas: { pg_catalog: ["pg_class"], public: ["app_user"], auth: ["accounts"], pgrst: [] },
    });
    seedDeps(t);
    expect(await run(["neon", "seed"], t.deps)).not.toBe(0);
    expect(t.err.join("\n")).toContain("auth.accounts");
    expect(t.statements.some((s) => s.startsWith("DROP SCHEMA"))).toBe(false);
    expect(migrated(t)).toBe(false);
    expect(names(t)).toEqual(["production", "seed"]);
    expect(t.branches.find((b) => b.name === "seed")?.id).toBe("br-1");
  });

  it("leaves no production-data branch when emptying it fails", async () => {
    const t = fakeCli({
      branches: ["production", "seed"],
      parents: { seed: "production" },
      failSchemaOnly: true,
      failSql: true,
    });
    seedDeps(t);
    expect(await run(["neon", "seed"], t.deps)).not.toBe(0);
    expect(names(t)).toEqual(["production", "seed"]);
    expect(t.branches.find((b) => b.name === "seed")?.id).toBe("br-1");
    expect(migrated(t)).toBe(false);
  });

  it("deletes the new branch when the migration fails", async () => {
    const t = fakeCli({ branches: ["production"] });
    seedDeps(t);
    const exec = t.deps.exec;
    t.deps.exec = async (c, a, o) =>
      a.includes("migrate") ? { stdout: "", code: 4 } : exec(c, a, o);
    expect(await run(["neon", "seed"], t.deps)).toBe(4);
    expect(names(t)).toEqual(["production"]);
  });

  it("deletes the new branch when db/seed.ts throws", async () => {
    const t = fakeCli({ branches: ["production"] });
    t.deps.importModule = async (specifier) =>
      specifier.endsWith("db/seed.ts")
        ? {
            default: async () => {
              throw new Error("bad row");
            },
          }
        : { db: "the-db" };
    expect(await run(["neon", "seed"], t.deps)).not.toBe(0);
    expect(t.err.join("\n")).toContain("bad row");
    expect(names(t)).toEqual(["production"]);
  });

  it("says loudly to delete seed-next by hand when its cleanup fails", async () => {
    const t = fakeCli({ branches: ["production"], failDelete: ["seed-next"] });
    t.deps.importModule = async (specifier) =>
      specifier.endsWith("db/seed.ts")
        ? {
            default: async () => {
              throw new Error("bad row");
            },
          }
        : { db: "the-db" };
    expect(await run(["neon", "seed"], t.deps)).not.toBe(0);
    const message = t.err.join("\n");
    expect(message).toContain("bad row");
    expect(message).toContain("DELETE seed-next BY HAND");
    expect(message).toContain("production data");
    expect(names(t)).toEqual(["production", "seed-next"]);
  });

  it("gives the way out when the rename fails after the old seed is gone", async () => {
    const t = fakeCli({ branches: ["production", "seed"], failRename: true });
    seedDeps(t);
    expect(await run(["neon", "seed"], t.deps)).not.toBe(0);
    const message = t.err.join("\n");
    expect(message).toContain("neon branches rename seed-next seed");
    expect(message).toContain("clean");
    expect(names(t)).toEqual(["production", "seed-next"]);
  });

  it("keeps the old seed and says what is left when it cannot be deleted", async () => {
    const t = fakeCli({ branches: ["production", "seed"], failDelete: ["seed"] });
    seedDeps(t);
    expect(await run(["neon", "seed"], t.deps)).not.toBe(0);
    const message = t.err.join("\n");
    expect(message).toContain("neon branches delete seed");
    expect(message).toContain("neon branches rename seed-next seed");
    expect(names(t)).toEqual(["production", "seed", "seed-next"]);
  });

  it("refuses to touch a new branch that resolves to production's endpoint", async () => {
    const t = fakeCli({
      branches: ["production"],
      failSchemaOnly: true,
      asProduction: ["seed-next"],
    });
    seedDeps(t);
    expect(await run(["neon", "seed"], t.deps)).not.toBe(0);
    expect(t.err.join("\n")).toContain(hostOf("production", false));
    expect(t.statements).toEqual([]);
    expect(migrated(t)).toBe(false);
    expect(names(t)).toEqual(["production"]);
  });

  it("refuses a new branch that resolves to the endpoint of a default branch named main", async () => {
    const t = fakeCli({
      branches: ["main"],
      defaultBranch: "main",
      failSchemaOnly: true,
      asProduction: ["seed-next"],
    });
    seedDeps(t);
    expect(await run(["neon", "seed"], t.deps)).not.toBe(0);
    expect(t.err.join("\n")).toContain(hostOf("main", false));
    expect(t.statements).toEqual([]);
    expect(migrated(t)).toBe(false);
    expect(names(t)).toEqual(["main"]);
  });

  it("refuses a project with no default branch, creating nothing", async () => {
    const t = fakeCli({ branches: ["seed"], defaultBranch: "none" });
    seedDeps(t);
    expect(await run(["neon", "seed"], t.deps)).not.toBe(0);
    expect(t.err.join("\n")).toContain("default branch");
    expect(neonCalls(t.calls).map((a) => a[1])).toEqual(["list"]);
  });

  it("fails when no branch can be created", async () => {
    const t = fakeCli({ branches: ["production"], failCreate: true });
    seedDeps(t);
    expect(await run(["neon", "seed"], t.deps)).not.toBe(0);
    expect(t.statements).toEqual([]);
  });
});

describe("stack neon reset-preview", () => {
  it("re-cuts preview from seed and prints its pooled URL", async () => {
    const t = fakeCli({ branches: ["production", "seed", "preview"] });
    expect(await run(["neon", "reset-preview"], t.deps)).toBe(0);
    const verbs = neonCalls(t.calls).map((a) => a[1]);
    expect(verbs.indexOf("delete")).toBeLessThan(verbs.indexOf("create"));
    const create = neonCalls(t.calls).find((a) => a[1] === "create");
    expect(create).toEqual(expect.arrayContaining(["--name", "preview", "--parent", "seed"]));
    expect(t.out.join("\n")).toContain(hostOf("preview", true));
    expect(t.calls.some((c) => c.command === "vercel")).toBe(false);
  });

  describe("--set-vercel", () => {
    let dir = "";
    beforeEach(() => {
      dir = mkdtempSync(join(tmpdir(), "stack-set-vercel-"));
      mkdirSync(join(dir, ".vercel"));
      writeFileSync(
        join(dir, ".vercel", "project.json"),
        JSON.stringify({ projectId: "prj_fake", orgId: "team_fake" }),
      );
    });
    afterEach(() => rmSync(dir, { recursive: true, force: true }));
    /** The fake CLI, run in a directory `vercel link` has linked. */
    const linked = (t: ReturnType<typeof fakeCli>) => {
      t.deps.cwd = dir;
      return t;
    };
    /** The `vercel env add` calls (the guard's `vercel api` metadata reads are not writes). */
    const vercelAdds = (t: ReturnType<typeof fakeCli>) =>
      t.calls.filter((c) => c.command === "vercel" && c.args[0] === "env");

    it("writes preview's pooled and direct URLs as sensitive Preview variables, via stdin", async () => {
      const t = linked(fakeCli({ branches: ["production", "seed", "preview"] }));
      expect(await run(["neon", "reset-preview", "--set-vercel"], t.deps)).toBe(0);
      expect(vercelAdds(t).map((c) => c.args)).toEqual([
        [
          "env",
          "add",
          "DATABASE_URL",
          "--environment",
          "preview",
          "--sensitive",
          "--force",
          "--yes",
        ],
        [
          "env",
          "add",
          "DATABASE_URL_UNPOOLED",
          "--environment",
          "preview",
          "--sensitive",
          "--force",
          "--yes",
        ],
      ]);
      expect(t.vercelEnv).toEqual({
        DATABASE_URL: urlOf("preview", true),
        DATABASE_URL_UNPOOLED: urlOf("preview", false),
      });
    });

    it("never prints either URL, nor puts one in an argument", async () => {
      const t = linked(fakeCli({ branches: ["production", "seed", "preview"] }));
      expect(await run(["neon", "reset-preview", "--set-vercel"], t.deps)).toBe(0);
      const printed = [...t.out, ...t.err].join("\n");
      expect(printed).not.toContain("s3cret");
      expect(printed).not.toContain(hostOf("preview", true));
      expect(printed).not.toContain(hostOf("preview", false));
      for (const call of vercelAdds(t)) expect(call.args.join(" ")).not.toContain("s3cret");
    });

    // `vercel env add` reads stdin as it starts: a value still on its way arrives as empty.
    it("reads every URL in full before the first vercel env add starts", async () => {
      const t = linked(fakeCli({ branches: ["production", "seed", "preview"] }));
      expect(await run(["neon", "reset-preview", "--set-vercel"], t.deps)).toBe(0);
      const order = t.calls.map((c) => `${c.command} ${c.args[0]}`);
      const lastNeon = order.lastIndexOf("neon connection-string");
      expect(lastNeon).toBeLessThan(order.indexOf("vercel env"));
      for (const call of vercelAdds(t)) expect(call.options?.input).toMatch(/^postgres:\/\/\S+$/);
    });

    it("refuses, setting nothing, when preview resolves to production's endpoint", async () => {
      const t = linked(
        fakeCli({ branches: ["production", "seed", "preview"], asProduction: ["preview"] }),
      );
      expect(await run(["neon", "reset-preview", "--set-vercel"], t.deps)).toBe(1);
      expect(t.err.join("\n")).toContain("production's endpoint");
      expect(vercelAdds(t)).toEqual([]);
    });

    it("fails, naming the variable and not its value, when vercel env add fails", async () => {
      const t = linked(
        fakeCli({ branches: ["production", "seed", "preview"], vercelEnvAddCode: 1 }),
      );
      expect(await run(["neon", "reset-preview", "--set-vercel"], t.deps)).toBe(1);
      const printed = [...t.out, ...t.err].join("\n");
      expect(printed).toContain("vercel env add DATABASE_URL failed");
      expect(printed).not.toContain("s3cret");
      expect(vercelAdds(t)).toHaveLength(1);
    });

    it("refuses, changing nothing, when Preview's variable is shared with Production", async () => {
      const shared = {
        id: "env_1",
        key: "DATABASE_URL",
        type: "encrypted",
        target: ["production", "preview"],
        value: "FAKE-VALUE-NEVER-PRINTED",
      };
      const t = linked(
        fakeCli({ branches: ["production", "seed", "preview"], vercelEnvs: [shared] }),
      );
      expect(await run(["neon", "reset-preview", "--set-vercel"], t.deps)).toBe(1);
      const printed = [...t.out, ...t.err].join("\n");
      expect(printed).toContain("DATABASE_URL is one Vercel variable for Preview and production");
      expect(printed).not.toContain("FAKE-VALUE-NEVER-PRINTED");
      // Nothing changed: no branch was re-cut and nothing was written to Vercel.
      expect(neonCalls(t.calls).some((a) => a[1] === "delete" || a[1] === "create")).toBe(false);
      expect(t.calls.some((c) => c.command === "vercel" && c.args[0] === "env")).toBe(false);
    });

    it("asks for `vercel link`, changing nothing, when the directory is not linked", async () => {
      rmSync(join(dir, ".vercel"), { recursive: true });
      const t = linked(fakeCli({ branches: ["production", "seed", "preview"] }));
      expect(await run(["neon", "reset-preview", "--set-vercel"], t.deps)).toBe(1);
      expect(t.err.join("\n")).toContain(
        "this directory is not linked to a Vercel project: run `vercel link`.",
      );
      expect(t.calls).toEqual([]);
    });

    it("asks for `vercel link`, changing nothing, when .vercel/project.json holds null", async () => {
      writeFileSync(join(dir, ".vercel", "project.json"), "null");
      const t = linked(fakeCli({ branches: ["production", "seed", "preview"] }));
      expect(await run(["neon", "reset-preview", "--set-vercel"], t.deps)).toBe(1);
      expect(t.err).toEqual([
        "this directory is not linked to a Vercel project: run `vercel link`.",
      ]);
      expect(t.calls).toEqual([]);
    });

    it("reads the variables' metadata in the team's scope, and reports a failed read by endpoint and exit code", async () => {
      const t = linked(fakeCli({ branches: ["production", "seed", "preview"] }));
      const fallback = t.deps.exec;
      t.deps.exec = async (command, args, options) => {
        if (command === "vercel" && args[0] === "api") {
          t.calls.push({ command, args, options });
          return { stdout: "FAKE-VALUE-NEVER-PRINTED", code: 1 };
        }
        return fallback(command, args, options);
      };
      expect(await run(["neon", "reset-preview", "--set-vercel"], t.deps)).toBe(1);
      expect(t.calls.map((c) => c.args)).toEqual([
        ["api", "/v10/projects/prj_fake/env?teamId=team_fake", "--raw"],
      ]);
      const printed = [...t.out, ...t.err].join("\n");
      expect(printed).toContain("vercel api /v10/projects/prj_fake/env failed (exit 1)");
      expect(printed).not.toContain("FAKE-VALUE-NEVER-PRINTED");
    });

    it("replaces a Preview-only variable, and ignores other environments' own ones", async () => {
      const t = linked(
        fakeCli({
          branches: ["production", "seed", "preview"],
          vercelEnvs: [
            { id: "env_p", key: "DATABASE_URL", type: "encrypted", target: ["production"] },
            { id: "env_v", key: "DATABASE_URL", type: "encrypted", target: ["preview"] },
            {
              id: "env_u",
              key: "DATABASE_URL_UNPOOLED",
              type: "encrypted",
              target: ["development"],
            },
          ],
        }),
      );
      expect(await run(["neon", "reset-preview", "--set-vercel"], t.deps)).toBe(0);
      expect(Object.keys(t.vercelEnv).sort()).toEqual(["DATABASE_URL", "DATABASE_URL_UNPOOLED"]);
    });
  });
});

describe("stack neon", () => {
  it("rejects a missing or unknown subcommand with its usage", async () => {
    for (const argv of [["neon"], ["neon", "nope"]]) {
      const t = fakeCli();
      expect(await run(argv, t.deps)).toBe(2);
      expect(t.err).toEqual(["usage: stack neon seed | stack neon reset-preview [--set-vercel]"]);
      expect(t.calls).toEqual([]);
    }
  });
});
