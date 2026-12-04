// The front end's `./stack` entry, which the `stack` CLI loads for an app whose package.json lists `@wwchen/stack-fe`. Every `stack` command loads this module, so at load it imports nothing but the core's contracts: no React, LDS, Storybook or Next module.
import { BLOCK_FILES, packageBlocks, type StackFactory, type StackPackage } from "@wwchen/stack";

/** `blocks/` sits beside `src/` and `dist/`, so one relative path serves both and an installed package. */
const BLOCKS = new URL("../blocks/", import.meta.url);

/** The files the front end owns in an app, each read from `files/` at its own path. */
const FILES = new URL("../files/", import.meta.url);

/** The paths of the files the front end owns in an app. */
const OWNED_FILES = [
  ".claude/rules/stack-ui.md",
  ".storybook/main.ts",
  "storybook-deploy/vercel.json",
] as const;

/**
 * The front end's package, which takes no settings: its agent rules and `.gitignore` entries the UI rules file, the Storybook config and the preview's deploy config, which `stack sync` writes.
 */
function fe() {
  return {
    name: "@wwchen/stack-fe",
    blocks: packageBlocks(BLOCKS, [BLOCK_FILES.agents, BLOCK_FILES.claude, BLOCK_FILES.gitignore]),
    files: OWNED_FILES.map((path) => ({ path, source: new URL(path, FILES) })),
  } satisfies StackPackage;
}

export default fe satisfies StackFactory;
