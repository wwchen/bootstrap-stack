// `GET /api/connections/<provider>/callback`: where the provider sends people back. It stores the token, encrypted, only for the signed-in person who started the flow in this browser, and lands on the start's `next` with `?connection=<provider>&result=<code>`.
import { auth } from "@/lib/auth";
import { connections } from "@/lib/connections";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const session = await auth.getSession(request.headers);
  return connections.callback(request, session?.user.id ?? null);
}
