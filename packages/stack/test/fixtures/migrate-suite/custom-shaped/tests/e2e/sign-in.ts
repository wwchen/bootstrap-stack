// Sign-in once came from @wwchen/stack/auth; this comment keeps naming it.
import type { Session } from "@wwchen/stack/auth";
import { countSinkLines, waitForMagicLink } from "@wwchen/stack/mail";

export { safeNext } from "@wwchen/stack/auth";

/** Text that mentions a module, never an import of it. */
export const note = "Moved out of @wwchen/stack/auth into its own package.";

/** A string that is exactly an old module path, as a test's module mock names it. */
export const mocked = "@wwchen/stack/mail";

export async function nextLink(sink: string, session: Session | null): Promise<string> {
  const { sessionProxy } = await import("@wwchen/stack/auth/proxy");
  void sessionProxy;
  void session;
  return waitForMagicLink(sink, countSinkLines(sink));
}
