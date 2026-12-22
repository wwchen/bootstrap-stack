/**
 * The `signUp` option of `betterAuthProvider`: whether anyone may get an account, and how many sign-in mails one address and the whole app may have.
 */

/** `{ open: false }` is invite-only, as is leaving the option out. */
export type SignUp =
  | { open: false }
  | {
      open: true;
      /** Mails one address may have per window (the magic-link lifetime). Defaults to 3. */
      linksPerAddress?: number;
      /** Mails the whole app may send per UTC day. Defaults to 50. */
      linksPerDay?: number;
    };

/** The caps of an app with sign-up open. */
export type SignUpCaps = { linksPerAddress: number; linksPerDay: number };

const DEFAULT_LINKS_PER_ADDRESS = 3;
const DEFAULT_LINKS_PER_DAY = 50;

function cap(name: "linksPerAddress" | "linksPerDay", value: number | undefined, fallback: number) {
  const resolved = value ?? fallback;
  if (!Number.isInteger(resolved) || resolved < 1) {
    throw new Error(`signUp.${name} must be a positive integer`);
  }
  return resolved;
}

/** The caps, or null when sign-up is closed. Throws when a cap is not a positive integer. */
export function resolveSignUp(signUp: SignUp | undefined): SignUpCaps | null {
  if (!signUp?.open) return null;
  return {
    linksPerAddress: cap("linksPerAddress", signUp.linksPerAddress, DEFAULT_LINKS_PER_ADDRESS),
    linksPerDay: cap("linksPerDay", signUp.linksPerDay, DEFAULT_LINKS_PER_DAY),
  };
}
