// Infra's entry for the app's `stack.config.ts`. Every `stack` command loads this module, so at load it imports nothing but the core's contracts: each command's module (and with the doctor, the Vercel CLI wrapper) loads only when that command runs.
import { BLOCK_FILES, type Command, packageBlocks, type StackPackage } from "@wwchen/stack";

/** `blocks/` sits beside `src/` and `dist/`, so one relative path serves both and an installed package. */
const BLOCKS = new URL("../blocks/", import.meta.url);

/**
 * Infra's package for the app's `stack.config.ts`: `stack vercel-build`, which runs every composed package's build steps and then `next build`, and `stack doctor`, which audits the linked Vercel project with infra's checks and every composed package's; and its agent rules, written by `stack sync-blocks`.
 */
export function infra() {
  return {
    name: "@wwchen/stack-infra",
    commands: {
      "vercel-build": async (): Promise<Command> => (await import("./vercel-build.ts")).vercelBuild,
      doctor: async (): Promise<Command> => (await import("./doctor.ts")).doctor,
    },
    blocks: packageBlocks(BLOCKS, [BLOCK_FILES.agents, BLOCK_FILES.claude]),
  } satisfies StackPackage;
}
