/** Trimmed and lower-cased: the one form an email is stored, looked up and counted against in. */
export function normaliseEmail(email: string): string {
  return email.trim().toLowerCase();
}
