import type { coreEnv } from "../env/core-env.ts";
import {
  BLOCK_FILES,
  BUILTIN_PACKAGE,
  type Check,
  CORE_PACKAGE,
  type DoctorCheck,
  packageBlocks,
  type StackPackage,
  starterFileChecks,
  type VariableOf,
} from "../stack/contracts.ts";
import { type CoreSettings, resolveCore } from "../stack/core-settings.ts";

/** The package's `blocks/`, beside `src/` and `dist/`, so one relative path serves both and an installed package. */
const BLOCKS = new URL("../../blocks/", import.meta.url);

/** The package's `files/`, which mirrors the app's paths, beside `src/` and `dist/`. */
const FILES = new URL("../../files/", import.meta.url);

/** The core's secrets, which a preview must hold its own values of. */
const PREVIEW_OWN_SECRETS = ["CRON_SECRET" satisfies VariableOf<typeof coreEnv>] as const;

/** `stack doctor`'s check of the core's secrets, which a preview must hold its own values of, never production's (runbook §3); named, so a failure names it. The Vercel reader loads only when the doctor runs it. */
const previewOwnSecrets: DoctorCheck = async (facts) =>
  (await import("../vercel/index.ts")).previewOwnSecretsCheck(PREVIEW_OWN_SECRETS)(facts);

/** `stack check`'s check for a policy of the app's own. Its reader of the app's files loads only when the check runs. */
const ownPolicy: Check = {
  name: "policy",
  run: async (ctx) => (await import("./policy.ts")).policyCheck.run(ctx),
};

/** The files the core owns in an app, each read from `files/` at its own path. */
const OWNED_FILES = ["next.config.ts", "src/app/api/health/route.ts"] as const;

/** `sync`'s second name, which the copier-update workflow and the tests of apps made before 0.11 run; the bare `stack` lists the command once, as `sync`. */
export const SYNC_SECOND_NAME = "sync-blocks";

/** The app's own files the core's owned files import: the health route's `env` (`@/lib/env`) and `next.config.ts`'s `next.config.app.ts`. */
const STARTER_FILES = ["src/lib/env.ts", "next.config.app.ts"] as const;

/** The section of the core's README that shows its starter files. */
const STARTER_SECTION = "Files the app writes";

/**
 * The core's own commands, checks, doctor check, blocks and files, as the package the host always runs first: `sync` (also run as `sync-blocks`), which loads its module when it runs and writes every composed package's blocks, files and generated modules; `check`, which loads its module when it runs, checks that sync is current and runs every package's checks; its check for a policy of the app's own, and its checks that the app has the files its owned files import; the check of the core's secrets, which a hosting package's `stack doctor` runs; its part in `stack launch`, which loads its module when it runs; the core's blocks; `next.config.ts` and the health route, which it owns; and its env fragment and resolved settings, for the app's generated modules. It refuses to build with settings that do not resolve.
 */
export function builtinPackage(settings?: CoreSettings): StackPackage {
  return {
    name: BUILTIN_PACKAGE,
    commands: {
      sync: async () => (await import("./sync.ts")).syncCommand,
      [SYNC_SECOND_NAME]: async () => (await import("./sync.ts")).syncCommand,
      check: async () => (await import("./check.ts")).checkCommand,
    },
    checks: [ownPolicy, ...starterFileChecks(CORE_PACKAGE, STARTER_SECTION, STARTER_FILES)],
    doctorChecks: [previewOwnSecrets],
    launch: async (run) => (await import("./launch.ts")).coreLaunch(run),
    blocks: packageBlocks(BLOCKS, Object.values(BLOCK_FILES)),
    files: OWNED_FILES.map((path) => ({ path, source: new URL(path, FILES) })),
    runtime: {
      env: { from: "@wwchen/stack/env", name: "coreEnv" },
      settings: {
        name: "coreConfig",
        type: { from: "@wwchen/stack", name: "CoreConfig" },
        value: resolveCore(settings),
      },
    },
  };
}
