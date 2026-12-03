// Sign-in's entry for the app's `stack.config.ts`. Every `stack` command loads this module, so at load it imports nothing but types: the user commands' module (and through it the core's database helpers and the app's auth object, Better Auth and Next) loads only when one of them runs, and `@wwchen/stack/vercel` only when `stack doctor` runs the check.
import type { Command, DoctorCheck, StackPackage } from "@wwchen/stack";
import type { AuthLoader } from "./commands/users.ts";

/** `blocks/` sits beside `src/` and `dist/`, so one relative path serves both and an installed package. */
const block = (name: string) => new URL(`../blocks/${name}`, import.meta.url);

/** `stack doctor`'s check of sign-in's secrets, which a preview must hold its own values of, never production's (runbook §3); named, so a failure names it. */
const previewOwnSecrets: DoctorCheck = async (facts) =>
  (await import("@wwchen/stack/vercel")).previewOwnSecretsCheck([
    "BETTER_AUTH_SECRET",
    "GOOGLE_CLIENT_SECRET",
  ])(facts);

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
    blocks: [
      { file: "AGENTS.md", source: block("AGENTS.md") },
      { file: "CLAUDE.md", source: block("CLAUDE.md") },
      { file: ".env.example", source: block("env.example") },
    ],
  } satisfies StackPackage;
}
