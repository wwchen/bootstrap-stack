// Sign-in's `./stack` entry, which the `stack` CLI loads for an app whose package.json lists sign-in. Every `stack` command loads this module, so at load it imports nothing but the core's contracts: the user commands' module (and through it the database package's branch helpers and the app's auth object, Better Auth and Next) loads only when one of them runs, and `@wwchen/stack/vercel` only when `stack doctor` runs the check.
import {
  BLOCK_FILES,
  type Command,
  type DoctorCheck,
  type PackageSettings,
  packageBlocks,
  type StackFactory,
  type StackPackage,
  starterFileChecks,
  type VariableOf,
} from "@wwchen/stack";
import type { AuthLoader } from "./commands/users.ts";
import type { authEnv } from "./env.ts";

/** `blocks/` sits beside `src/` and `dist/`, so one relative path serves both and an installed package. */
const BLOCKS = new URL("../blocks/", import.meta.url);

/** `files/` mirrors the app's paths, beside `src/` and `dist/`. */
const FILES = new URL("../files/", import.meta.url);

/** The files sign-in owns in an app, each read from `files/` at its own path: the request hook, Better Auth's routes and the sign-in page's server actions. They do not depend on the settings. */
const OWNED_FILES = [
  "src/proxy.ts",
  "src/app/api/auth/[...all]/route.ts",
  "src/app/(auth)/actions.ts",
] as const;

/** The app's own file sign-in reads: `auth`, which its route and sign-in actions import from `@/lib/auth` and `stack.config.ts`'s loader imports for the user commands. */
const STARTER_FILES = ["src/lib/auth.ts"] as const;

/** Sign-in's secrets, which a preview must hold its own values of. */
const PREVIEW_OWN_SECRETS = [
  "BETTER_AUTH_SECRET",
  "GOOGLE_CLIENT_SECRET",
] as const satisfies readonly VariableOf<typeof authEnv>[];

/** `stack doctor`'s check of sign-in's secrets, which a preview must hold its own values of, never production's (runbook §3); named, so a failure names it. */
const previewOwnSecrets: DoctorCheck = async (facts) =>
  (await import("@wwchen/stack/vercel")).previewOwnSecretsCheck(PREVIEW_OWN_SECRETS)(facts);

/** What `stack.config.ts` gives sign-in: `auth` loads the app's auth object (`() => import("./src/lib/auth.ts").then((m) => m.auth)`); a command calls it only once its database is set, and nothing calls it at load. */
export type AuthSettings = { auth: AuthLoader };

/** Sign-in's settings for `defineStack({ settings })`. */
export function authSettings(settings: AuthSettings): PackageSettings<AuthSettings> {
  return { package: "@wwchen/stack-auth", settings };
}

/**
 * Sign-in's package: `stack user:create` and `stack user:role`, its check for `stack doctor`, `stack check`'s check that the app has its auth object, its agent rules and `.env.example` variables, its request hook, routes and sign-in actions, all written by `stack sync`, and its env fragment, for the app's generated env module. It refuses to build without its settings, because the commands need the app's auth object.
 */
function auth(settings: AuthSettings | undefined) {
  if (settings === undefined) {
    throw new Error(
      'needs its settings in stack.config.ts: `defineStack({ settings: [authSettings({ auth: () => import("./src/lib/auth.ts").then((m) => m.auth) })] })`',
    );
  }
  const command = (name: "userCreate" | "userRole") => async (): Promise<Command> => {
    const run = (await import("./commands/users.ts"))[name];
    return (ctx, args) => run(ctx, args, settings.auth);
  };
  return {
    name: "@wwchen/stack-auth",
    commands: {
      "user:create": command("userCreate"),
      "user:role": command("userRole"),
    },
    doctorChecks: [previewOwnSecrets],
    checks: starterFileChecks("@wwchen/stack-auth", "Files the app writes", STARTER_FILES),
    blocks: packageBlocks(BLOCKS, [BLOCK_FILES.agents, BLOCK_FILES.claude, BLOCK_FILES.envExample]),
    files: OWNED_FILES.map((path) => ({ path, source: new URL(path, FILES) })),
    runtime: { env: { from: "@wwchen/stack-auth/env", name: "authEnv" } },
  } satisfies StackPackage;
}

export default auth satisfies StackFactory<AuthSettings>;
