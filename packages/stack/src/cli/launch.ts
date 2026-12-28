import { join } from "node:path";
import type { coreEnv } from "../env/core-env.ts";
import {
  type LaunchPart,
  type LaunchRun,
  type LaunchVariable,
  type VariableOf,
  VERCEL_TARGET,
} from "../stack/contracts.ts";
import { readJsonFile } from "../vercel/index.ts";

/** A secret of the core's: made for each of Production and Preview, and readable, because a person may have to give it to a monitor. */
const made = (name: VariableOf<typeof coreEnv>): LaunchVariable => ({
  name,
  environments: [VERCEL_TARGET.production, VERCEL_TARGET.preview],
  readable: true,
  value: "made",
});

/** The core's part in `stack launch`: the secret Vercel's schedule sends, for an app whose `vercel.json` has one, and the health route's token, for an app with a package that has something to check. */
export async function coreLaunch(run: LaunchRun): Promise<LaunchPart> {
  const crons = readJsonFile(join(run.cwd, "vercel.json"))?.crons;
  const variables: LaunchVariable[] = [];
  if (Array.isArray(crons) && crons.length > 0) variables.push(made("CRON_SECRET"));
  if (run.packages.some((pkg) => pkg.runtime?.health)) variables.push(made("HEALTH_TOKEN"));
  return { variables };
}
