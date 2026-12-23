// Owned by @wwchen/stack-auth: `stack sync` writes this file.
//
// `POST /api/auth/without-mail`: signs in as an existing user without mail by answering 303 to the sign-in link, which the browser or client follows at the top level and so keeps the session cookie. Two callers:
// - tests and scripts send JSON `{ "email": "…", "next": "/path" }` as `application/json`, and on a preview the `x-preview-sign-in-secret` header; every refusal is a 404, so the route does not announce itself;
// - the sign-in page's form posts `email`, `next` and on a preview `secret`; a refusal goes back to the page's address with `?failed=<code>&next=<path>`. A form posted from anywhere but this app's own pages is a 404.
// Wherever signing in without mail is off (always in production) both get a 404. A native form post, not a server action: Next fetches a same-host redirect from a server action itself, which would spend the single-use link and keep its cookie from the browser.
import { clientIp, isJsonRequest, isSameOrigin, safeNext } from "@wwchen/stack/http";
import { auth } from "@/lib/auth";
import { env } from "@/lib/env";

export const dynamic = "force-dynamic";

const notFound = () =>
  Response.json({ error: { code: "not_found", message: "Not found." } }, { status: 404 });

/** A 303, so the browser follows with a GET. */
const seeOther = (location: string) =>
  new Response(null, { status: 303, headers: { location, "cache-control": "no-store" } });

type Input = { email: string; next?: string; secret?: string };

/** The JSON body's `email` and `next` and the header's secret, or null for a body that is not a JSON object with a string `email`. */
async function jsonInput(request: Request): Promise<Input | null> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return null;
  }
  if (typeof body !== "object" || body === null) return null;
  const { email, next } = body as Record<string, unknown>;
  if (typeof email !== "string") return null;
  const secret = request.headers.get("x-preview-sign-in-secret");
  return {
    email,
    ...(typeof next === "string" ? { next } : {}),
    ...(secret !== null ? { secret } : {}),
  };
}

/** The form's `email`, `next` and `secret`, each empty when missing. */
async function formInput(request: Request): Promise<Input> {
  let form: FormData | null = null;
  try {
    form = await request.formData();
  } catch {
    // An unreadable form reads as an empty one, which is refused.
  }
  const field = (name: string) => {
    const value = form?.get(name);
    return typeof value === "string" ? value : "";
  };
  const secret = field("secret");
  return { email: field("email"), next: field("next"), ...(secret !== "" ? { secret } : {}) };
}

export async function POST(request: Request): Promise<Response> {
  if (auth.withoutMail() === false) return notFound();
  const type = (request.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  const fromForm = type === "application/x-www-form-urlencoded";
  if (fromForm && !isSameOrigin(request)) return notFound();
  if (!fromForm && !isJsonRequest(request)) return notFound();
  const input = fromForm ? await formInput(request) : await jsonInput(request);
  if (!input) return notFound();
  const result = await auth.signInWithoutMail({
    ...input,
    clientAddress: clientIp(request.headers, env.TRUSTED_PROXY_HOPS),
  });
  if (result.ok && result.redirect) return seeOther(result.redirect);
  if (!fromForm) return notFound();
  const code = result.ok ? "unavailable" : result.code;
  const next = encodeURIComponent(safeNext(input.next));
  return seeOther(`${auth.signInPath}?failed=${code}&next=${next}`);
}
