// Sign-in's `./stack` entry, which the `stack` CLI loads for an app whose package.json lists sign-in. Every `stack` command loads this module, so at load it imports nothing but the core's contracts and its own settings' resolution: the user commands' module (and through it the database package's branch helpers and the app's auth object, Better Auth and Next) loads only when one of them runs, and `@wwchen/stack/vercel` and the `assume` checks only when `stack doctor` runs them.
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
import type { AssumeConfig, AssumeSettings } from "./assume/config.ts";
import type { AuthLoader } from "./commands/users.ts";
import { resolveAuth } from "./config.ts";
import type { authEnv } from "./env.ts";

/** `blocks/` sits beside `src/` and `dist/`, so one relative path serves both and an installed package. */
const BLOCKS = new URL("../blocks/", import.meta.url);

/** `files/` mirrors the app's paths, beside `src/` and `dist/`. */
const FILES = new URL("../files/", import.meta.url);

/** The request hook, which carries the settings' public paths. */
const PROXY = "src/proxy.ts";

/** The files sign-in owns in an app, each read from `files/` at its own path: the request hook, Better Auth's routes and the route that signs in without mail, the sign-in page's server actions, and the components for acting and signing in without mail. */
const OWNED_FILES = [
  PROXY,
  "src/app/api/auth/[...all]/route.ts",
  "src/app/api/auth/without-mail/route.ts",
  "src/app/(auth)/actions.ts",
  "src/app/(auth)/assume-banner.tsx",
  "src/app/(auth)/assume-picker.tsx",
  "src/app/(auth)/sign-in-without-mail.tsx",
] as const;

/** The shipped proxy's line that the public paths replace. */
const PROXY_CALL = "export const proxy = sessionProxy();";

/** `const publicPaths = [...]` as Biome lays it out under the shared config's 100 columns: one line when it fits, else one path a line. */
function publicPathsConst(paths: readonly string[]): string {
  const items = paths.map((path) => JSON.stringify(path));
  const line = `const publicPaths = [${items.join(", ")}];`;
  return line.length <= 100
    ? line
    : `const publicPaths = [\n${items.map((item) => `  ${item},`).join("\n")}\n];`;
}

/** The shipped proxy, with `paths` open to anyone. */
function withPublicPaths(source: string, paths: readonly string[]): string {
  if (!source.includes(PROXY_CALL)) throw new Error(`it has no \`${PROXY_CALL}\` line`);
  return source.replace(
    PROXY_CALL,
    () => `${publicPathsConst(paths)}\n\nexport const proxy = sessionProxy({ publicPaths });`,
  );
}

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

/** `stack doctor`'s check that `PREVIEW_SIGN_IN_SECRET` never targets Production; named, so a failure names it. */
const previewSignInSecretNotInProduction: DoctorCheck = async (facts) =>
  (await import("./assume/doctor.ts")).signInSecretNotInProductionCheck(facts);

/** `stack doctor`'s check of the preview's setting for signing in without mail against Preview's `PREVIEW_SIGN_IN_SECRET`, for `config`. */
function previewSignInSecretFor(config: AssumeConfig): DoctorCheck {
  // Named, so a failure names it.
  const previewSignInSecretForPreview: DoctorCheck = async (facts) =>
    (await import("./assume/doctor.ts")).signInSecretForPreviewCheck(config)(facts);
  return previewSignInSecretForPreview;
}

/**
 * What `stack.config.ts` gives sign-in: `auth` loads the app's auth object (`() => import("./src/lib/auth.ts").then((m) => m.auth)`); a command calls it only once its database is set, and nothing calls it at load. `signInPath` is the sign-in page's address (default `/sign-in`), whose file stays `src/app/(auth)/sign-in/page.tsx`. `publicPaths` are the pages anyone may see, each with everything under it (`/` only itself), which `stack sync` also writes into the app's `src/proxy.ts`. `assume` is who may view the app as a user, impersonate someone and sign in without mail, per environment, over the defaults. `stack sync` writes all but `auth`, resolved, into the app's `src/stack/settings.ts`.
 */
export type AuthSettings = {
  auth: AuthLoader;
  signInPath?: string;
  publicPaths?: readonly string[];
  assume?: AssumeSettings;
};

/** Sign-in's settings for `defineStack({ settings })`. */
export function authSettings(settings: AuthSettings): PackageSettings<AuthSettings> {
  return { package: "@wwchen/stack-auth", settings };
}

/**
 * Sign-in's package: `stack user:create`, `stack user:role` and `stack user:remove`, its checks for `stack doctor`, `stack check`'s check that the app has its auth object, its agent rules and `.env.example` variables, its request hook (with the settings' public paths), routes, sign-in actions and components, all written by `stack sync`, and its env fragment and resolved settings, for the app's generated modules. It refuses to build without its settings, because the commands need the app's auth object, and with settings that do not resolve.
 */
function auth(settings: AuthSettings | undefined) {
  if (settings === undefined) {
    throw new Error(
      'needs its settings in stack.config.ts: `defineStack({ settings: [authSettings({ auth: () => import("./src/lib/auth.ts").then((m) => m.auth) })] })`',
    );
  }
  const config = resolveAuth(settings);
  const command =
    (name: "userCreate" | "userRole" | "userRemove") => async (): Promise<Command> => {
      const run = (await import("./commands/users.ts"))[name];
      return (ctx, args) => run(ctx, args, settings.auth);
    };
  return {
    name: "@wwchen/stack-auth",
    commands: {
      "user:create": command("userCreate"),
      "user:role": command("userRole"),
      "user:remove": command("userRemove"),
    },
    doctorChecks: [
      previewOwnSecrets,
      previewSignInSecretNotInProduction,
      previewSignInSecretFor(config.assume),
    ],
    checks: starterFileChecks("@wwchen/stack-auth", "Files the app writes", STARTER_FILES),
    blocks: packageBlocks(BLOCKS, [BLOCK_FILES.agents, BLOCK_FILES.claude, BLOCK_FILES.envExample]),
    files: OWNED_FILES.map((path) => ({
      path,
      source: new URL(path, FILES),
      ...(path === PROXY && config.publicPaths.length > 0
        ? { render: (text: string) => withPublicPaths(text, config.publicPaths) }
        : {}),
    })),
    runtime: {
      env: { from: "@wwchen/stack-auth/env", name: "authEnv" },
      settings: {
        name: "authConfig",
        type: { from: "@wwchen/stack-auth", name: "AuthConfig" },
        value: config,
      },
    },
  } satisfies StackPackage;
}

export default auth satisfies StackFactory<AuthSettings>;
