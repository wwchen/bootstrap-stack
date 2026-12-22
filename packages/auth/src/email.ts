import { z } from "zod";

/** Trimmed and lower-cased: the one form an email is stored, looked up and counted against in. */
export function normaliseEmail(email: string): string {
  return email.trim().toLowerCase();
}

// 254 characters is the longest address mail is delivered to (RFC 5321's limit on a path, less its angle brackets).
const emailSchema = z.email().max(254);

/** The address in its one form, or null when it is not an email of at most 254 characters. Every way an address comes in passes this: an admin adding a person, a request for a sign-in link, the provider's own route. */
export function validEmail(raw: string): string | null {
  const email = normaliseEmail(raw);
  return emailSchema.safeParse(email).success ? email : null;
}
