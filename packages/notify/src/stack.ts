// Mail's `./stack` entry, which the `stack` CLI loads for an app whose package.json lists mail. Every `stack` command loads this module, so it imports nothing at load: the part in `stack launch` loads only when it runs. This package imports no stack package, so the core's names it uses (its block files, a finding's severities, Vercel's targets) are written out here, each once.
import type { notifyEnv } from "./env.ts";
import type { Part, Run } from "./launch.ts";

/** The files `stack sync` writes mail's blocks into: the core's `BLOCK_FILES`. */
const BLOCK_FILES = ["AGENTS.md", "CLAUDE.md", ".gitignore", ".env.example"] as const;
/** A file `stack sync` writes a marked block into, and the URL of the file the block's text is read from. */
type Block = { file: (typeof BLOCK_FILES)[number]; source: URL };

/** A finding of `stack doctor`, which runs the check below on the linked Vercel project's variable metadata: the core's `Finding`. */
type Finding = { severity: "error" | "warning" | "info"; message: string };
/** The core's `Export`: an import specifier and an export name. */
type Export = { from: string; name: string };
type Facts = { envs: { key: string; target: string[] }[] };

/** The core's `VERCEL_TARGET`, the two mail's variables are for. */
export const PRODUCTION = "production";
export const PREVIEW = "preview";

/** Mail's secret, which a preview must hold its own value of. */
export const RESEND_API_KEY = "RESEND_API_KEY" satisfies keyof (typeof notifyEnv)["schema"];

/** `stack doctor`'s check of mail's variables: RESEND_API_KEY must hold Preview's own value, never production's (runbook §3). It mirrors `previewOwnSecretsCheck` from `@wwchen/stack/vercel`, predicate and message, because this package imports no stack package. */
async function sharedSecret({ envs }: Facts): Promise<Finding[]> {
  const shared = envs.some(
    (v) => v.key === RESEND_API_KEY && v.target.includes(PRODUCTION) && v.target.includes(PREVIEW),
  );
  if (!shared) return [];
  return [
    {
      severity: "warning",
      message: `${RESEND_API_KEY} is one variable for Production and Preview: give Preview its own value, so a preview can never use production's.`,
    },
  ];
}

/** `blocks/` sits beside `src/` and `dist/`, so one relative path serves both and an installed package. A block is named for its file without the leading dot, because npm leaves a `.gitignore` out of a published package. */
const block = (file: Block["file"]): Block => ({
  file,
  source: new URL(`../blocks/${file.replace(/^\./, "")}`, import.meta.url),
});

/**
 * Mail's package, which takes no settings: its check for `stack doctor`, its agent rules, `.gitignore` entries and `.env.example` variables, written by `stack sync`; its env fragment, for the app's generated env module; and its part in `stack launch`. Its shape is the stack's `StackPackage`, written out here because this package imports no stack package.
 */
export default function notify(): {
  name: string;
  doctorChecks: ((facts: Facts) => Promise<Finding[]>)[];
  blocks: Block[];
  runtime: { env: Export };
  launch: (run: Run) => Promise<Part>;
} {
  return {
    name: "@wwchen/stack-notify",
    doctorChecks: [sharedSecret],
    blocks: BLOCK_FILES.map(block),
    runtime: { env: { from: "@wwchen/stack-notify", name: "notifyEnv" } },
    launch: async (run) => (await import("./launch.ts")).mailLaunch(run),
  };
}
