// `stack check`'s check for a Content-Security-Policy of the app's own, in `vercel.json` or under `src/`. A header set on a response replaces the stack's, and `withStack` sees only the headers of `next.config.app.ts`. The check is there to catch a mistake, not to stop someone who means to get past it: a name put together at run time does.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { type Check, type CommandContext, GENERATED } from "../stack/contracts.ts";
import { isPolicyHeader, POLICY_ADVICE } from "../stack/core-settings.ts";

/** The app's Vercel settings, whose header rules apply to what the app serves. */
const VERCEL_JSON = "vercel.json";

const SOURCE = /\.(?:[cm]?[jt]s|[jt]sx)$/;

// A comment or a string, whichever starts first. The core has no TypeScript parser, and matching the two together keeps a `//` inside a string from starting a comment, and a quoted name inside a comment from counting. Reading text this way has limits: a quote or backtick in a regular expression or in JSX text can pair with a later one, a `//` that ends a regular expression hides the rest of its line, and JSX text that puts the name in quotes counts as a string.
const TOKENS =
  /\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:[^"\\\n]|\\[\s\S])*"|'(?:[^'\\\n]|\\[\s\S])*'|`(?:[^`\\]|\\[\s\S])*`/g;

/** Whether `source` has a string that is exactly the header's name. A string that only mentions it sets nothing. */
const namesHeader = (source: string) =>
  (source.match(TOKENS) ?? []).some(
    (token) => !token.startsWith("/") && isPolicyHeader(token.slice(1, -1)),
  );

/** Whether a header rule in the app's `vercel.json` sets the policy. An app may have no such file. */
function vercelJsonSetsPolicy(cwd: string): boolean {
  const file = join(cwd, VERCEL_JSON);
  if (!existsSync(file)) return false;
  type Rules = { headers?: { headers?: { key?: unknown }[] }[] } | null;
  let json: Rules;
  try {
    json = JSON.parse(readFileSync(file, "utf8")) as Rules;
  } catch (error) {
    throw new Error(`${VERCEL_JSON}: is not JSON: ${(error as Error).message}`);
  }
  const list = <T>(value: T[] | undefined): T[] => (Array.isArray(value) ? value : []);
  return list(json?.headers).some((rule) =>
    list(rule?.headers).some(
      (header) => typeof header?.key === "string" && isPolicyHeader(header.key),
    ),
  );
}

/** The app's own source files under `src/`, in path order: every script but those `stack sync` writes, which are the packages' to get right. */
function ownSources({ cwd, packages }: CommandContext): string[] {
  const root = join(cwd, "src");
  if (!existsSync(root)) return [];
  const written = new Set<string>([
    ...Object.values(GENERATED),
    ...packages.flatMap((pkg) => (pkg.files ?? []).map((file) => file.path)),
  ]);
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && SOURCE.test(entry.name))
    .map((entry) => relative(cwd, join(entry.parentPath, entry.name)).split(sep).join("/"))
    .filter((path) => !written.has(path))
    .sort();
}

export const policyCheck: Check = {
  name: "policy",
  async run(ctx) {
    const found = [
      ...(vercelJsonSetsPolicy(ctx.cwd) ? [VERCEL_JSON] : []),
      ...ownSources(ctx).filter((path) => namesHeader(readFileSync(join(ctx.cwd, path), "utf8"))),
    ];
    if (found.length > 0) throw new Error(`${found.join(", ")}: ${POLICY_ADVICE}`);
  },
};
