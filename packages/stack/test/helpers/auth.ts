import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { type AuthTables, betterAuthProvider } from "@wwchen/stack-auth/better-auth";
import { createMailer } from "@wwchen/stack-notify";
import { startTestDatabase, type TestDatabase } from "../../src/db/testing/index.ts";
import * as fixture from "../fixtures/schema.ts";

/**
 * A Better Auth provider over a throwaway database migrated from the fixture schema, with the mail sink as its inbox. Rate limiting is off: every request here comes from one address.
 */

export const BASE_URL = "http://localhost:3000";
export const SECRET = "test-secret-that-is-long-enough-for-better-auth";

export const fixtureMigrations = fileURLToPath(new URL("../fixtures/drizzle", import.meta.url));

export type Tables = AuthTables;

export const fixtureTables: Tables = {
  appUser: fixture.appUser,
  session: fixture.session,
  account: fixture.account,
  verification: fixture.verification,
  rateLimit: fixture.rateLimit,
};

export type AuthHarness = {
  database: TestDatabase<typeof fixture>;
  provider: ReturnType<typeof betterAuthProvider>;
  stop(): Promise<void>;
};

export async function startAuth(): Promise<AuthHarness> {
  const database = await startTestDatabase({
    schema: fixture,
    migrationsFolder: fixtureMigrations,
  });
  const sinkDir = mkdtempSync(join(tmpdir(), "stack-auth-"));
  return {
    database,
    provider: betterAuthProvider({
      db: database.db,
      tables: fixtureTables,
      baseURL: BASE_URL,
      secret: SECRET,
      mailer: createMailer({ mode: "sink", sinkPath: join(sinkDir, "links.log") }),
      rateLimit: false,
    }),
    stop: async () => {
      rmSync(sinkDir, { recursive: true, force: true });
      await database.stop();
    },
  };
}
