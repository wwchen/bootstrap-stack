// The app's files and directories the upgrade reads or writes by name, each written once.

export const PACKAGE_JSON = "package.json";
export const WORKSPACE = "pnpm-workspace.yaml";
export const STACK_CONFIG = "stack.config.ts";
export const VITEST_CONFIG = "vitest.config.ts";
export const DRIZZLE_CONFIG = "drizzle.config.ts";
export const BIOME_CONFIG = "biome.json";
/** The Biome config that may hold comments, which Biome reads only where there is no `biome.json`. */
export const BIOME_JSONC = "biome.jsonc";
/** The files `stack sync` writes whole, each with the package that owns it. */
export const FILES_RECORD = "stack.files.json";
/** The module `stack sync` generates with the fragments of the packages the app lists. */
export const GENERATED_ENV = "src/stack/env.ts";
/** The module `stack sync` generates with what the running app reads of `stack.config.ts`'s settings. */
export const GENERATED_SETTINGS = "src/stack/settings.ts";
/** The app's auth object, which `stack.config.ts`'s `authSettings` loader imports. */
export const AUTH_FILE = "src/lib/auth.ts";
/** Where `stack sync` of 0.14 to 0.16 wrote the `assume` settings: this release's deletes it. */
export const ASSUME_FILE = "src/lib/assume.ts";
/** The Next config the stack owns, which wraps the app's own `next.config.app.ts`. */
export const NEXT_CONFIG = "next.config.ts";
/** Next's request hook: sign-in's in an app with it, else the app's own. */
export const PROXY = "src/proxy.ts";
export const NODE_MODULES = "node_modules";

/** The files the stack's marked blocks go in, as Copier renders them. */
export const BLOCK_FILES = {
  agents: "AGENTS.md",
  claude: "CLAUDE.md",
  gitignore: ".gitignore",
  envExample: ".env.example",
} as const;
export type BlockFile = (typeof BLOCK_FILES)[keyof typeof BLOCK_FILES];
