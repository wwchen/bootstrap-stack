// `GET /api/connections/<provider>/callback`: where the provider sends people back. It stores the token, encrypted, only for the signed-in person who started the flow in this browser, and lands on the start's `next` with `?connection=<provider>&result=<code>`. While an admin acts as someone else it stores nothing and lands on `/` with `result=acting`: the start's `next` is inside the provider's signed state, which only `connections.callback` reads.
import type { ConnectResult } from "@wwchen/stack-connections";
import { auth } from "@/lib/auth";
import { connections } from "@/lib/connections";
import { env } from "@/lib/env";

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  ctx: { params: Promise<{ provider: string }> },
): Promise<Response> {
  const session = await auth.getSession(request.headers);
  if (session?.acting) {
    const landing = new URL("/", env.APP_URL);
    landing.searchParams.set("connection", (await ctx.params).provider);
    landing.searchParams.set("result", "acting" satisfies ConnectResult);
    return Response.redirect(landing, 303);
  }
  return connections.callback(request, session?.user.id ?? null);
}
