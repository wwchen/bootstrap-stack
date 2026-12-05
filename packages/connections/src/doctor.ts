// The package's own share of `stack doctor` (a composed hosting package's command), which its `./stack` entry loads only when the check runs.
import { type DoctorCheck, SEVERITY, type VariableOf, VERCEL_TARGET } from "@wwchen/stack";
import type { connectionsEnv } from "./env.ts";

const TOKEN_ENCRYPTION_KEY = "TOKEN_ENCRYPTION_KEY" satisfies VariableOf<typeof connectionsEnv>;

/** Production has `TOKEN_ENCRYPTION_KEY`: the key is optional in the env fragment and checked on first use, so without it the first connect in production fails. Silent when the API had more pages than were read, where the key may be. */
export const productionKeyCheck: DoctorCheck = async ({ envs, truncated }) => {
  const set = envs.some(
    (v) => v.key === TOKEN_ENCRYPTION_KEY && v.target.includes(VERCEL_TARGET.production),
  );
  if (set || truncated) return [];
  return [
    {
      severity: SEVERITY.warning,
      message: `${TOKEN_ENCRYPTION_KEY} is not set for Production: the first connect there fails. Make one with \`openssl rand -base64 32\` and keep it forever: a new key makes every stored token unreadable.`,
    },
  ];
};
