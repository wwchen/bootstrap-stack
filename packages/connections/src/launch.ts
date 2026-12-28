// Connected accounts' part in `stack launch`: the key that encrypts the tokens it stores, each environment its own. The package's `./stack` entry loads it only when `launch` runs.
import { type LaunchPart, type VariableOf, VERCEL_TARGET } from "@wwchen/stack";
import type { connectionsEnv } from "./env.ts";

const { production, preview } = VERCEL_TARGET;

const TOKEN_KEY = "TOKEN_ENCRYPTION_KEY" satisfies VariableOf<typeof connectionsEnv>;

export async function connectionsLaunch(): Promise<LaunchPart> {
  return { variables: [{ name: TOKEN_KEY, environments: [production, preview], value: "made" }] };
}
