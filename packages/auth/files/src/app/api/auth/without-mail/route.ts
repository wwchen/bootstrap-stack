// Owned by @wwchen/stack-auth: `stack sync` writes this file.
//
// `POST /api/auth/without-mail` with JSON `{ "email": "…", "next": "/path" }`, and on a preview the `x-preview-sign-in-secret` header: signs in as an existing user without mail, for tests and scripts, by answering 303 to the sign-in link. Every refusal is a 404, as is the route wherever signing in without mail is off (always in production), so it does not announce itself.
import { clientIp } from "@wwchen/stack/http";
import { auth } from "@/lib/auth";
import { env } from "@/lib/env";

export const dynamic = "force-dynamic";

const notFound = () =>
  Response.json({ error: { code: "not_found", message: "Not found." } }, { status: 404 });

/** The body's `email` and `next`, or null for a body that is not a JSON object with a string `email`. */
async function bodyOf(request: Request): Promise<{ email: string; next?: string } | null> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return null;
  }
  if (typeof body !== "object" || body === null) return null;
  const { email, next } = body as Record<string, unknown>;
  if (typeof email !== "string") return null;
  return typeof next === "string" ? { email, next } : { email };
}

export async function POST(request: Request): Promise<Response> {
  if (auth.withoutMail() === false) return notFound();
  const body = await bodyOf(request);
  if (!body) return notFound();
  const secret = request.headers.get("x-preview-sign-in-secret");
  const result = await auth.signInWithoutMail({
    ...body,
    ...(secret !== null ? { secret } : {}),
    clientAddress: clientIp(request.headers, env.TRUSTED_PROXY_HOPS),
  });
  if (!result.ok || !result.redirect) return notFound();
  return new Response(null, {
    status: 303,
    headers: { location: result.redirect, "cache-control": "no-store" },
  });
}
