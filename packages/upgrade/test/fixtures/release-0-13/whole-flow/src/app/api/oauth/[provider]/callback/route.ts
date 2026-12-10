import { connections } from "@/lib/connections";
import { currentUserId } from "@/lib/session";

export async function GET(request: Request): Promise<Response> {
  return connections.callback(request, await currentUserId());
}
