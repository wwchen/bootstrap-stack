// `GET /api/connections/<provider>/start[?next=<path>]`: sends a signed-in person to the provider to approve access, and back to `next` afterwards. A signed-out person signs in first and comes back here. An admin acting as someone else lands on `next` with `?connection=<provider>&result=acting`: the account they would connect is their own, and it would be stored under the other person.
import { safeNext } from "@wwchen/stack/http";
import type { ConnectResult } from "@wwchen/stack-connections";
import { auth } from "@/lib/auth";
import { connections } from "@/lib/connections";
import { env } from "@/lib/env";

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  ctx: { params: Promise<{ provider: string }> },
): Promise<Response> {
  const url = new URL(request.url);
  const session = await auth.getSession(request.headers);
  if (!session) {
    const signIn = new URL("/sign-in", env.APP_URL);
    signIn.searchParams.set("next", `${url.pathname}${url.search}`);
    return Response.redirect(signIn, 307);
  }
  const { provider } = await ctx.params;
  const next = safeNext(url.searchParams.get("next"));
  if (session.acting) {
    const landing = new URL(next, env.APP_URL);
    landing.searchParams.set("connection", provider);
    landing.searchParams.set("result", "acting" satisfies ConnectResult);
    return Response.redirect(landing, 303);
  }
  return connections.start(session.user.id, provider, next);
}
