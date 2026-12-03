// Sign-in's entry for the app's `stack.config.ts`. Every `stack` command loads this module, so at load it imports nothing but types: the user commands' module (and through it the core's database helpers and the app's auth object, Better Auth and Next) loads only when one of them runs.
import type { Command, DoctorCheck, StackPackage } from "@wwchen/stack";
import type { AuthLoader } from "./commands/users.ts";

/** `blocks/` sits beside `src/` and `dist/`, so one relative path serves both and an installed package. */
const block = (name: string) => new URL(`../blocks/${name}`, import.meta.url);

/** Sign-in's secrets a preview must hold its own value of, never production's (runbook §3). */
const PREVIEW_OWN_SECRETS = ["BETTER_AUTH_SECRET", "GOOGLE_CLIENT_SECRET"] as const;

/** `stack doctor`'s check of sign-in's variables: a warning for each secret that is one variable for Production and Preview. */
const sharedSecrets: DoctorCheck = async ({ envs }) =>
  PREVIEW_OWN_SECRETS.filter((key) =>
    envs.some(
      (v) => v.key === key && v.target.includes("production") && v.target.includes("preview"),
    ),
  ).map((key) => ({
    severity: "warning",
    message: `${key} is one variable for Production and Preview: give Preview its own value, so a preview can never use production's.`,
  }));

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
    doctorChecks: [sharedSecrets],
    blocks: [
      { file: "AGENTS.md", source: block("AGENTS.md") },
      { file: "CLAUDE.md", source: block("CLAUDE.md") },
      { file: ".env.example", source: block("env.example") },
    ],
  } satisfies StackPackage;
}
