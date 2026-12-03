// Mail's entry for the app's `stack.config.ts`. Every `stack` command loads this module, so it imports nothing.

/** A file `stack sync-blocks` writes a marked block into, and the block's text. */
type Block = { file: "CLAUDE.md" | "AGENTS.md" | ".env.example" | ".gitignore"; source: URL };

/** A finding of `stack doctor`, which runs the check below on the linked Vercel project's variable metadata. */
type Finding = { severity: "error" | "warning" | "info"; message: string };
type Facts = { envs: { key: string; target: string[] }[] };

/** `stack doctor`'s check of mail's variables: RESEND_API_KEY must hold Preview's own value, never production's (runbook §3). It mirrors `previewOwnSecretsCheck` from `@wwchen/stack/vercel`, predicate and message, because this package imports no stack package. */
async function sharedSecret({ envs }: Facts): Promise<Finding[]> {
  const key = "RESEND_API_KEY";
  const shared = envs.some(
    (v) => v.key === key && v.target.includes("production") && v.target.includes("preview"),
  );
  if (!shared) return [];
  return [
    {
      severity: "warning",
      message: `${key} is one variable for Production and Preview: give Preview its own value, so a preview can never use production's.`,
    },
  ];
}

/** `blocks/` sits beside `src/` and `dist/`, so one relative path serves both and an installed package. */
const block = (name: string) => new URL(`../blocks/${name}`, import.meta.url);

/**
 * Mail's package for the app's `stack.config.ts`: its check for `stack doctor`, and its agent rules, `.gitignore` entries and `.env.example` variables, written by `stack sync-blocks`. Its shape is the stack's `StackPackage`, written out here because this package imports no stack package.
 */
export function notify(): {
  name: string;
  doctorChecks: ((facts: Facts) => Promise<Finding[]>)[];
  blocks: Block[];
} {
  return {
    name: "@wwchen/stack-notify",
    doctorChecks: [sharedSecret],
    blocks: [
      { file: "AGENTS.md", source: block("AGENTS.md") },
      { file: "CLAUDE.md", source: block("CLAUDE.md") },
      { file: ".gitignore", source: block("gitignore") },
      { file: ".env.example", source: block("env.example") },
    ],
  };
}
