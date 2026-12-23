import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { countSinkLines, createMailer, waitForLink } from "@wwchen/stack-notify";
import {
  type AuthTables,
  type BetterAuthProviderOptions,
  betterAuthProvider,
  type SignUp,
} from "../../src/better-auth/index.ts";
import { type AuthConfig, resolveAuth } from "../../src/config.ts";
import type { AuthProvider } from "../../src/types.ts";
import * as fixture from "../fixtures/schema.ts";
import { startTestDatabase, type TestDatabase } from "./database.ts";

/**
 * A Better Auth provider over a throwaway database migrated from the fixture schema, with the mail sink as its inbox.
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
  assumeEvent: fixture.assumeEvent,
};

export const fixtureSignUpLimit = fixture.signUpLimit;

/** The config an app with no settings of its own has, with `over` laid over it. */
export const authConfig = (over: Partial<AuthConfig> = {}): AuthConfig => ({
  ...resolveAuth({}),
  ...over,
});

/** The options a harness provider takes beyond its database, tables, URL, secret and mailer. */
type Extra = Partial<
  Omit<Extract<BetterAuthProviderOptions, { signUp?: { open: false } }>, "tables" | "signUp">
>;

export type AuthHarness = {
  database: TestDatabase;
  sink: string;
  provider: AuthProvider;
  /** Another provider over the same database and sink, with its own options. */
  build(extra?: Extra): AuthProvider;
  /** Another provider over the same database and sink, with sign-up open. */
  buildOpen(signUp?: Omit<Extract<SignUp, { open: true }>, "open">, extra?: Extra): AuthProvider;
  stop(): Promise<void>;
};

export async function startAuth(): Promise<AuthHarness> {
  const database = await startTestDatabase({
    migrationsFolder: fixtureMigrations,
  });
  const sinkDir = mkdtempSync(join(tmpdir(), "stack-auth-"));
  const sink = join(sinkDir, "links.log");
  const shared = () => ({
    db: database.db,
    baseURL: BASE_URL,
    secret: SECRET,
    mailer: createMailer({ mode: "sink", sinkPath: sink }),
  });
  const build = (extra: Extra = {}) =>
    betterAuthProvider({ ...shared(), tables: fixtureTables, ...extra });
  const buildOpen = (
    signUp: Omit<Extract<SignUp, { open: true }>, "open"> = {},
    extra: Extra = {},
  ) =>
    betterAuthProvider({
      ...shared(),
      tables: { ...fixtureTables, signUpLimit: fixtureSignUpLimit },
      signUp: { open: true, ...signUp },
      ...extra,
    });
  return {
    database,
    sink,
    provider: build(),
    build,
    buildOpen,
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
  const result = await provider.signIn.magicLink(email, "/", "/sign-in?next=%2F");
  if (!result.ok) throw new Error(`magic link refused: ${result.code}`);
  const link = await waitForLink(sink, before, 2_000);
  const cookie = sessionCookie(await provider.handler(new Request(link)));
  if (!cookie) throw new Error("the link set no session cookie");
  return cookie;
}
