import { spawn } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { startTestDatabase, type TestDatabase } from "@wwchen/stack-db/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";

/**
 * `stack user:create`, for real: the built CLI loads this app's `stack.config.ts`, whose `authSettings` loader imports `src/lib/auth.ts` with Node's type stripping (so everything it reaches must use relative `.ts` imports), and adds the user to a throwaway database. Nothing is mocked.
 */

const root = fileURLToPath(new URL("../..", import.meta.url));
const stackBin = join(root, "node_modules", "@wwchen", "stack", "dist", "cli", "index.js");

/** Runs the CLI in this app, against `url`; resolves with its exit code and output. */
function stack(args: string[], url: string) {
  return new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve, reject) => {
    const child = spawn(process.execPath, [stackBin, ...args], {
      cwd: root,
      env: { ...process.env, DATABASE_URL: url, DATABASE_URL_UNPOOLED: "", NODE_ENV: "test" },
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, stdout, stderr }));
  });
}

describe("stack user:create", () => {
  let database: TestDatabase<typeof schema>;

  beforeAll(async () => {
    database = await startTestDatabase({ schema, migrationsFolder: join(root, "drizzle") });
  });

  afterAll(async () => {
    await database.stop();
  });

  it("adds an admin through the app's own auth", async () => {
    // A test pool holds PGlite's one connection only while it runs a query, so the CLI's own pool gets it in between.
    const result = await stack(
      ["user:create", " New.Person@Example.com ", "--admin"],
      database.url,
    );

    expect(result.stdout).toContain("created new.person@example.com as an admin");
    expect(result.code).toBe(0);
    const rows = await database.db
      .select({ email: schema.appUser.email, role: schema.appUser.role })
      .from(schema.appUser)
      .where(eq(schema.appUser.email, "new.person@example.com"));
    expect(rows).toEqual([{ email: "new.person@example.com", role: "admin" }]);
  });

  it("refuses the same person twice", async () => {
    // Its own user, so it does not lean on the test above.
    const first = await stack(["user:create", "twice@example.com"], database.url);
    expect(first.code).toBe(0);

    const result = await stack(["user:create", " Twice@Example.com "], database.url);

    expect(result.code).toBe(1);
    expect(result.stderr).toContain("already exists");
    const rows = await database.db
      .select({ email: schema.appUser.email })
      .from(schema.appUser)
      .where(eq(schema.appUser.email, "twice@example.com"));
    expect(rows).toHaveLength(1);
  });
});
