"use server";
// Owned by @wwchen/stack: `copier update` rewrites this file.
//
// The sign-in page's server actions: thin wrappers around the stack's sign-in functions, which must
// run as server actions because that is where Next lets them set cookies (Google's signed state,
// sign-out's cleared session). Each answers with a redirect that carries a short code, never free
// text; the sign-in page turns the code into a message.
import { safeNext } from "@wwchen/stack/auth";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";

function field(form: FormData, name: string): string {
  const value = form.get(name);
  return typeof value === "string" ? value : "";
}

function signInPath(code: string, next: string): string {
  return `/sign-in?${code}&next=${encodeURIComponent(next)}`;
}

/**
 * `<form action={requestMagicLink}>` with `email` and `next`. Every address gets the same answer,
 * `?sent=1`, whether anyone added it or not; only a refusal (`rate_limited`, `invalid_email`,
 * `unavailable`) differs, and none of those says anything about the address.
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
