// Sign-in's entry for the app's `stack.config.ts`. Every `stack` command loads this module, so at load it imports nothing but the core's contracts: the user commands' module (and through it the core's database helpers and the app's auth object, Better Auth and Next) loads only when one of them runs, and `@wwchen/stack/vercel` only when `stack doctor` runs the check.
import {
  BLOCK_FILES,
  type Command,
  type DoctorCheck,
  packageBlocks,
  type StackPackage,
  type VariableOf,
} from "@wwchen/stack";
import type { AuthLoader } from "./commands/users.ts";
import type { authEnv } from "./env.ts";

/** `blocks/` sits beside `src/` and `dist/`, so one relative path serves both and an installed package. */
const BLOCKS = new URL("../blocks/", import.meta.url);

/** Sign-in's secrets, which a preview must hold its own values of. */
const PREVIEW_OWN_SECRETS = [
  "BETTER_AUTH_SECRET",
  "GOOGLE_CLIENT_SECRET",
] as const satisfies readonly VariableOf<typeof authEnv>[];

/** `stack doctor`'s check of sign-in's secrets, which a preview must hold its own values of, never production's (runbook §3); named, so a failure names it. */
const previewOwnSecrets: DoctorCheck = async (facts) =>
  (await import("@wwchen/stack/vercel")).previewOwnSecretsCheck(PREVIEW_OWN_SECRETS)(facts);

/**
 * Sign-in's package for the app's `stack.config.ts`: `stack user:create` and `stack user:role`, its check for `stack doctor`, and its agent rules and `.env.example` variables, written by `stack sync-blocks`. `auth` loads the app's auth object (`() => import("./src/lib/auth.ts").then((m) => m.auth)`); a command calls it only once its database is set, and nothing calls it at load.
 */
export function authCommands(opts: { auth: AuthLoader }) {
  const command = (name: "userCreate" | "userRole") => async (): Promise<Command> => {
    const run = (await import("./commands/users.ts"))[name];
    return (ctx, args) => run(ctx, args, opts.auth);
  };
  return {
    name: "@wwchen/stack-auth",
    commands: {
      "user:create": command("userCreate"),
      "user:role": command("userRole"),
    },
    doctorChecks: [previewOwnSecrets],
    blocks: packageBlocks(BLOCKS, [BLOCK_FILES.agents, BLOCK_FILES.claude, BLOCK_FILES.envExample]),
  } satisfies StackPackage;
}
