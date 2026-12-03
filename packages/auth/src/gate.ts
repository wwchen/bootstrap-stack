import type { Gate } from "@wwchen/stack";
import type { Session } from "./types.ts";

/**
 * A gate over `getSession`, the core's `Gate<Session>`: no session is a 401; with `admin`, a signed-in user who is not an admin is a 404, never a 403, so an admin route does not announce itself; otherwise the session is the principal. A failing session read throws, for `apiHandler` to answer as a bug.
 */
export function sessionGate(
  getSession: (headers: Headers) => Promise<Session | null>,
  opts: { admin?: boolean } = {},
): Gate<Session> {
  return async (headers) => {
    const session = await getSession(headers);
    if (!session) return { ok: false, status: 401 };
    if (opts.admin && session.user.role !== "admin") return { ok: false, status: 404 };
    return { ok: true, principal: session };
  };
}
