// Connected accounts' `./stack` entry, which the `stack` CLI loads for an app whose package.json lists `@wwchen/stack-connections`. Every `stack` command loads this module, so at load it imports nothing but the core's contracts: `@wwchen/stack/vercel` and the package's own check load only when `stack doctor` runs them, and the part in `stack launch` only when that runs.
import {
  BLOCK_FILES,
  type DoctorCheck,
  packageBlocks,
  type StackFactory,
  type StackPackage,
} from "@wwchen/stack";

/** `blocks/` sits beside `src/` and `dist/`, so one relative path serves both and an installed package. */
const BLOCKS = new URL("../blocks/", import.meta.url);

/** `files/` mirrors the app's paths, beside `src/` and `dist/`. */
const FILES = new URL("../files/", import.meta.url);

/** The rules for writing a provider, which load in every app with the package, whatever its layout. */
const RULES = ".claude/rules/stack-connections.md";

/** `stack doctor`'s check that a preview holds its own `TOKEN_ENCRYPTION_KEY`, never production's; named, so a failure names it. */
const previewOwnKey: DoctorCheck = async (facts) =>
  (await import("@wwchen/stack/vercel")).previewOwnSecretsCheck(["TOKEN_ENCRYPTION_KEY"])(facts);

/** `stack doctor`'s check that Production has `TOKEN_ENCRYPTION_KEY`; named, so a failure names it. */
const productionKey: DoctorCheck = async (facts) =>
  (await import("./doctor.ts")).productionKeyCheck(facts);

/**
 * Connected accounts' package, which takes no settings: its agent rules and `.env.example` variable, which `stack sync` writes; its rules for writing a provider, an owned file; its two `stack doctor` checks of `TOKEN_ENCRYPTION_KEY`; its env fragment, for the app's generated env module; and that variable for `stack launch` to set.
 */
function connections() {
  return {
    name: "@wwchen/stack-connections",
    doctorChecks: [previewOwnKey, productionKey],
    blocks: packageBlocks(BLOCKS, [BLOCK_FILES.agents, BLOCK_FILES.claude, BLOCK_FILES.envExample]),
    files: [{ path: RULES, source: new URL(RULES, FILES) }],
    runtime: { env: { from: "@wwchen/stack-connections/env", name: "connectionsEnv" } },
    launch: async () => (await import("./launch.ts")).connectionsLaunch(),
  } satisfies StackPackage;
}

export default connections satisfies StackFactory;
