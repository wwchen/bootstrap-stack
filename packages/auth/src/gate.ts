import type { Gate } from "@wwchen/stack";
import type { Session } from "./types.ts";

/** The methods a see-only session may use: the ones that only read. */
const READ_METHODS: ReadonlySet<string> = new Set(["GET", "HEAD"]);

/**
 * A gate over `getSession`, the core's `Gate<Session>`: no session is a 401; with `admin`, a session whose user is not an admin is a 404, never a 403, so an admin route does not announce itself; a session impersonating in `see` is a 403 for any method but GET and HEAD, the one 403 there is, said to an admin who knows they only look; otherwise the session is the principal. A failing session read throws, for `apiHandler` to answer as a bug.
 */
export function sessionGate(
  getSession: (headers: Headers) => Promise<Session | null>,
  opts: { admin?: boolean } = {},
): Gate<Session> {
  return async (headers, request) => {
    const session = await getSession(headers);
    if (!session) return { ok: false, status: 401 };
    if (opts.admin && session.user.role !== "admin") return { ok: false, status: 404 };
    if (session.acting?.mode === "see" && !READ_METHODS.has(request.method.toUpperCase())) {
      return { ok: false, status: 403 };
    }
    return { ok: true, principal: session };
  };
}
