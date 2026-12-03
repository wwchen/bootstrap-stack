// Mail's entry for the app's `stack.config.ts`. Every `stack` command loads this module, so it imports nothing.

/** A file `stack sync-blocks` writes a marked block into, and the block's text. */
type Block = { file: "CLAUDE.md" | "AGENTS.md" | ".env.example" | ".gitignore"; source: URL };

/** `blocks/` sits beside `src/` and `dist/`, so one relative path serves both and an installed package. */
const block = (name: string) => new URL(`../blocks/${name}`, import.meta.url);

/**
 * Mail's package for the app's `stack.config.ts`: its agent rules, `.gitignore` entries and `.env.example` variables, written by `stack sync-blocks`. Its shape is the stack's `StackPackage`, written out here because this package imports no stack package.
 */
export function notify(): { name: string; blocks: Block[] } {
  return {
    name: "@wwchen/stack-notify",
    blocks: [
      { file: "AGENTS.md", source: block("AGENTS.md") },
      { file: "CLAUDE.md", source: block("CLAUDE.md") },
      { file: ".gitignore", source: block("gitignore") },
      { file: ".env.example", source: block("env.example") },
    ],
  };
}
