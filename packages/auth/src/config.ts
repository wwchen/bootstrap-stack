// Sign-in's settings as the running app reads them, and their resolution from what `stack.config.ts` gives `authSettings`. This module stays light enough for the `/stack` entry, which every `stack` command loads, and for the request hook's bundle: it imports the `assume` settings' resolution alone.
import { type AssumeConfig, type AssumeSettings, resolveAssume } from "./assume/config.ts";

/** The path Next serves the sign-in page at, from its file `src/app/(auth)/sign-in/page.tsx`, whatever its address is. */
export const SIGN_IN_PAGE = "/sign-in";

/** `AuthSettings` resolved, without the app's auth object: what `stack sync` writes into the app's `src/stack/settings.ts` as `authConfig`. */
export type AuthConfig = {
  /** The sign-in page's address: where a visitor with no session, a refused sign-in and a sign-out go. */
  signInPath: string;
  /** The pages anyone may see, each with everything under it (`/` only itself). */
  publicPaths: readonly string[];
  /** Who may view the app as a user, impersonate someone and sign in without mail, in each environment. */
  assume: AssumeConfig;
};

/** An address for the sign-in page: `/`-separated segments with no trailing `/`. No dot, so it is never a file's name or `..`. */
const ADDRESS = /^(?:\/[A-Za-z0-9_~-]+)+$/;

/** What the sign-in page's address may not be under: the app's API, Next's own files, and the page's own path, though it may be that path itself. */
const TAKEN = ["/api", "/_next", SIGN_IN_PAGE];

/** A path `sessionProxy` can match: `/`, or `/`-separated segments of URL-safe characters with no trailing `/`. */
const PAGE_PATH = /^\/(?:[A-Za-z0-9._~-]+(?:\/[A-Za-z0-9._~-]+)*)?$/;

/** What is wrong with `signInPath` as an address for the sign-in page, if anything. */
function addressProblem(signInPath: string): string | undefined {
  const named = `signInPath ${JSON.stringify(signInPath)}`;
  if (!ADDRESS.test(signInPath)) {
    return `${named} is not an address for the sign-in page: write it as /segment or /segment/segment, in letters, digits and - _ ~, with no trailing /.`;
  }
  if (signInPath === SIGN_IN_PAGE) return undefined;
  const taken = TAKEN.find((path) => `${signInPath}/`.startsWith(`${path}/`));
  return taken && `${named} is under ${taken}, which is taken: choose another address.`;
}

/**
 * Sign-in's settings as the running app reads them, defaults included. Throws one line per problem, naming the setting and what is wrong with it: an address the sign-in page cannot have, a public path the proxy cannot match, and `assume` settings that do not resolve.
 */
export function resolveAuth(settings: {
  signInPath?: string;
  publicPaths?: readonly string[];
  assume?: AssumeSettings;
}): AuthConfig {
  const { signInPath = SIGN_IN_PAGE } = settings;
  const publicPaths = settings.publicPaths ?? [];
  const problems: string[] = [];
  const refuse = (problem: string) => problems.push(`stack.config.ts: authSettings ${problem}`);

  const address = addressProblem(signInPath);
  if (address) refuse(address);
  for (const path of publicPaths) {
    if (!PAGE_PATH.test(path)) {
      refuse(
        `publicPaths ${JSON.stringify(path)} is not a page path: write it as / or /segment/segment, in letters, digits and - . _ ~, with no trailing /.`,
      );
    }
  }
  let assume: AssumeConfig | undefined;
  try {
    assume = resolveAssume(settings.assume);
  } catch (error) {
    refuse((error as Error).message);
  }
  if (assume === undefined || problems.length > 0) throw new Error(problems.join("\n"));
  return { signInPath, publicPaths, assume };
}
