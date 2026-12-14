"use server";
// Owned by @wwchen/stack-auth: `stack sync` writes this file.
//
// The sign-in page's server actions, and those of the banner and picker for acting: thin wrappers around the stack's sign-in functions, which must run as server actions because that is where Next lets them set cookies (Google's signed state, sign-out's cleared session). Each answers with a redirect that carries a short code, never free text; the sign-in page turns the code into a message.
//
// Starting and stopping acting end in `redirect()`, never in a render of the same request (`revalidatePath`, `refresh`): Next keeps the action's `next-action` header visible to that render, so an impersonation that may only see would make the `(app)` layout's `requireSession` throw `ReadOnlySessionError`. The redirect makes the next page a request of its own.
import { clientIp, safeNext } from "@wwchen/stack/http";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { env } from "@/lib/env";

function field(form: FormData, name: string): string {
  const value = form.get(name);
  return typeof value === "string" ? value : "";
}

function signInPath(code: string, next: string): string {
  return `/sign-in?${code}&next=${encodeURIComponent(next)}`;
}

/**
 * `<form action={requestMagicLink}>` with `email` and `next`. Every address gets the same answer, `?sent=1`, whether anyone added it or not; only a refusal (`invalid_email`, `unavailable`) differs, and none of those says anything about the address.
 */
export async function requestMagicLink(form: FormData): Promise<void> {
  const next = safeNext(field(form, "next"));
  const result = await auth.requestMagicLink({ email: field(form, "email"), next });
  redirect(signInPath(result.ok ? "sent=1" : `failed=${result.code}`, next));
}

/** `<form action={startGoogleSignIn}>` with `next`: off to Google, or back with a code. */
export async function startGoogleSignIn(form: FormData): Promise<void> {
  const next = safeNext(field(form, "next"));
  const result = await auth.startGoogleSignIn(next);
  if (result.ok && result.redirect) redirect(result.redirect);
  redirect(signInPath(`failed=${result.ok ? "unavailable" : result.code}`, next));
}

/** `<form action={signOut}>`: ends the session and goes to sign-in. */
export async function signOut(): Promise<void> {
  await auth.signOut();
  redirect("/sign-in");
}

/**
 * `<form action={signInWithoutMail}>` with `email`, `next` and, on a preview, `secret`: signs in as an existing user by following the sign-in link straight away, where `auth.withoutMail()` allows it. A refusal (`refused`, `unavailable`) goes back to sign-in with its code.
 */
export async function signInWithoutMail(form: FormData): Promise<void> {
  const next = safeNext(field(form, "next"));
  const secret = field(form, "secret");
  const result = await auth.signInWithoutMail({
    email: field(form, "email"),
    next,
    ...(secret !== "" ? { secret } : {}),
    clientAddress: clientIp(await headers(), env.TRUSTED_PROXY_HOPS),
  });
  if (result.ok && result.redirect) redirect(result.redirect);
  redirect(signInPath(`failed=${result.ok ? "unavailable" : result.code}`, next));
}

/** Where starting to act lands: `/`, or `/?assume=<code>` for a refusal (`not_allowed`, `unknown_user`, `self`). */
function actingPath(result: { ok: true } | { ok: false; code: string }): string {
  return result.ok ? "/" : `/?assume=${result.code}`;
}

/** `<form action={impersonate}>` with `email`: an admin starts impersonating that user, in this environment's mode, and lands on `/`. */
export async function impersonate(form: FormData): Promise<void> {
  redirect(actingPath(await auth.assume.impersonate(field(form, "email"))));
}

/** `<form action={viewAsUser}>`: an admin starts viewing the app as a user, and lands on `/`. */
export async function viewAsUser(): Promise<void> {
  redirect(actingPath(await auth.assume.viewAsUser()));
}

/** `<form action={stopActing}>`: back to the signed-in user's own session, on `/`. */
export async function stopActing(): Promise<void> {
  await auth.assume.stop();
  redirect("/");
}
