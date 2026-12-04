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

/** The package's `files/`, which mirrors the app's paths, beside `src/` and `dist/`. */
const FILES = new URL("../../files/", import.meta.url);

/** The core's secrets, which a preview must hold its own values of. */
const PREVIEW_OWN_SECRETS = [
  "CRON_SECRET" satisfies VariableOf<typeof coreEnv>,
  "TOKEN_ENCRYPTION_KEY" satisfies VariableOf<typeof connectionsEnv>,
] as const;

/** `stack doctor`'s check of the core's secrets, which a preview must hold its own values of, never production's (runbook §3); named, so a failure names it. The Vercel reader loads only when the doctor runs it. */
const previewOwnSecrets: DoctorCheck = async (facts) =>
  (await import("../vercel/index.ts")).previewOwnSecretsCheck(PREVIEW_OWN_SECRETS)(facts);

/** The files the core owns in an app, each read from `files/` at its own path. */
const OWNED_FILES = [
  "next.config.ts",
  "src/app/api/health/route.ts",
  ".claude/rules/stack-ui.md",
] as const;

/**
 * The core's own command, doctor check, blocks and files, as the package the host always runs first: `sync`, which loads its module when it runs and writes every composed package's blocks, files and generated modules; `check`, which loads its module when it runs, checks that sync is current and runs every package's checks; the check of the core's secrets, which a hosting package's `stack doctor` runs; the core's blocks; `next.config.ts`, the health route and its UI rules, which it owns; and its env fragment, for the app's generated env module.
 */
export function builtinPackage(): StackPackage {
  return {
    name: BUILTIN_PACKAGE,
    commands: {
      sync: async () => (await import("./sync.ts")).syncCommand,
      check: async () => (await import("./check.ts")).checkCommand,
    },
    doctorChecks: [previewOwnSecrets],
    blocks: packageBlocks(BLOCKS, Object.values(BLOCK_FILES)),
    files: OWNED_FILES.map((path) => ({ path, source: new URL(path, FILES) })),
    runtime: { env: { from: "@wwchen/stack/env", name: "coreEnv" } },
  };
}
