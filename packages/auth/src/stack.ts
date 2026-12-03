// Sign-in's entry for the app's `stack.config.ts`. Every `stack` command loads this module, so it imports nothing: neither Better Auth, Next nor this package's index.

/** A file `stack sync-blocks` writes a marked block into, and the block's text. */
type Block = { file: "CLAUDE.md" | "AGENTS.md" | ".env.example" | ".gitignore"; source: URL };

/** `blocks/` sits beside `src/` and `dist/`, so one relative path serves both and an installed package. */
const block = (name: string) => new URL(`../blocks/${name}`, import.meta.url);

/**
 * Sign-in's package for the app's `stack.config.ts`: its agent rules and `.env.example` variables, written by `stack sync-blocks`. `auth` loads the app's auth object; nothing here calls it at load. Its shape is the stack's `StackPackage`, written out here because this package does not depend on the stack.
 */
export function authCommands(_opts: { auth: () => Promise<unknown> }): {
  name: string;
  blocks: Block[];
} {
  return {
    name: "@wwchen/stack-auth",
    blocks: [
      { file: "AGENTS.md", source: block("AGENTS.md") },
      { file: "CLAUDE.md", source: block("CLAUDE.md") },
      { file: ".env.example", source: block("env.example") },
    ],
  };
}
