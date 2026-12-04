import type { connectionsEnv } from "../connections/env.ts";
import type { coreEnv } from "../env/core-env.ts";
import {
  BLOCK_FILES,
  BUILTIN_PACKAGE,
  type DoctorCheck,
  packageBlocks,
  type StackPackage,
  type VariableOf,
} from "../stack/contracts.ts";

/** The package's `blocks/`, beside `src/` and `dist/`, so one relative path serves both and an installed package. */
const BLOCKS = new URL("../../blocks/", import.meta.url);

/** The core's secrets, which a preview must hold its own values of. */
const PREVIEW_OWN_SECRETS = [
  "CRON_SECRET" satisfies VariableOf<typeof coreEnv>,
  "TOKEN_ENCRYPTION_KEY" satisfies VariableOf<typeof connectionsEnv>,
] as const;

/** `stack doctor`'s check of the core's secrets, which a preview must hold its own values of, never production's (runbook §3); named, so a failure names it. The Vercel reader loads only when the doctor runs it. */
const previewOwnSecrets: DoctorCheck = async (facts) =>
  (await import("../vercel/index.ts")).previewOwnSecretsCheck(PREVIEW_OWN_SECRETS)(facts);

/**
 * The core's own command, doctor check and blocks, as the package the host always runs first: `sync`, which loads its module when it runs and writes every composed package's blocks, files and generated modules; the check of the core's secrets, which a hosting package's `stack doctor` runs; and the core's blocks.
 */
export function builtinPackage(): StackPackage {
  return {
    name: BUILTIN_PACKAGE,
    commands: {
      sync: async () => (await import("./sync.ts")).syncCommand,
    },
    doctorChecks: [previewOwnSecrets],
    blocks: packageBlocks(BLOCKS, Object.values(BLOCK_FILES)),
  };
}
