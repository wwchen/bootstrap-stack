import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { type authTables, betterAuthProvider } from "../../src/auth/better-auth/index.ts";
import type { AuthProvider } from "../../src/auth/types.ts";
import { startTestDatabase, type TestDatabase } from "../../src/db/testing/index.ts";
import { countSinkLines, createMailer, waitForMagicLink } from "../../src/mail/index.ts";
import * as fixture from "../fixtures/schema.ts";

/**
 * A Better Auth provider over a throwaway database migrated from the fixture schema, with the mail
 * sink as its inbox. Rate limiting is off: every request here comes from one address.
 */

export const BASE_URL = "http://localhost:3000";
export const SECRET = "test-secret-that-is-long-enough-for-better-auth";

export const fixtureMigrations = fileURLToPath(new URL("../fixtures/drizzle", import.meta.url));

export type Tables = ReturnType<typeof authTables>;

export const fixtureTables: Tables = {
  appUser: fixture.appUser,
  session: fixture.session,
  account: fixture.account,
  verification: fixture.verification,
};

export type AuthHarness = {
  database: TestDatabase<typeof fixture>;
  sink: string;
  provider: AuthProvider;
  /** Another provider over the same database and sink, with its own options. */
  build(extra?: Partial<Parameters<typeof betterAuthProvider>[0]>): AuthProvider;
  stop(): Promise<void>;
};

export async function startAuth(): Promise<AuthHarness> {
  const database = await startTestDatabase({
    schema: fixture,
    migrationsFolder: fixtureMigrations,
  });
  const sinkDir = mkdtempSync(join(tmpdir(), "stack-auth-"));
  const sink = join(sinkDir, "links.log");
  const build = (extra: Partial<Parameters<typeof betterAuthProvider>[0]> = {}) =>
    betterAuthProvider({
      db: database.db,
      tables: fixtureTables,
      baseURL: BASE_URL,
      secret: SECRET,
      mailer: createMailer({ mode: "sink", sinkPath: sink }),
      rateLimit: false,
      ...extra,
    });
  return {
    database,
    sink,
    provider: build(),
    build,
    stop: async () => {
      rmSync(sinkDir, { recursive: true, force: true });
      await database.stop();
    },
  };
}

/** The `name=value` of the session cookie a response sets, if it sets one. */
export function sessionCookie(response: Response): string | undefined {
  return response.headers
    .getSetCookie()
    .find((cookie) => /session_token=[^;]+/.test(cookie))
    ?.split(";")[0];
}

export function headersWith(cookie: string): Headers {
  return new Headers({ cookie });
}

/** Requests a link for `email`, reads it from the sink, opens it, and returns the session cookie. */
export async function signInByMagicLink(
  provider: AuthProvider,
  sink: string,
  email: string,
): Promise<string> {
  const before = countSinkLines(sink);
  const result = await provider.signIn.magicLink(email, "/");
  if (!result.ok) throw new Error(`magic link refused: ${result.code}`);
  const link = await waitForMagicLink(sink, before, 2_000);
  const cookie = sessionCookie(await provider.handler(new Request(link)));
  if (!cookie) throw new Error("the link set no session cookie");
  return cookie;
}
