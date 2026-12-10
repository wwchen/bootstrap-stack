// `GET /api/connections/<provider>/start[?next=<path>]`: sends a signed-in person to the provider to approve access, and back to `next` afterwards. A signed-out person signs in first and comes back here.
import { safeNext } from "@wwchen/stack/http";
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
  return connections.start(session.user.id, provider, safeNext(url.searchParams.get("next")));
}
