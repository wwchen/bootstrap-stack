import {
  BLOCK_FILES,
  BUILTIN_PACKAGE,
  packageBlocks,
  type StackPackage,
} from "../stack/contracts.ts";

/** The package's `blocks/`, beside `src/` and `dist/`, so one relative path serves both and an installed package. */
const BLOCKS = new URL("../../blocks/", import.meta.url);

/**
 * The core's own command and blocks, as the package the host always runs first: `sync`, which loads its module when it runs and writes every composed package's blocks, files and generated modules, and the core's blocks.
 */
export function builtinPackage(): StackPackage {
  return {
    name: BUILTIN_PACKAGE,
    commands: {
      sync: async () => (await import("./sync.ts")).syncCommand,
    },
    blocks: packageBlocks(BLOCKS, Object.values(BLOCK_FILES)),
  };
}
