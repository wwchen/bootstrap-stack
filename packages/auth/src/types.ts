import type { RateLimitStore } from "./limits.ts";
/**
 * The provider-agnostic auth types. An app only ever sees these: whichever provider runs sign-in, a session's user is an `app_user` row, and a sign-in answers with a short, normalised code.
 */

/** The two roles. Granted by an admin, never assumed: a user with no admin role reads as `user`. */
export type Role = "admin" | "user";

export type AppUser = {
  id: string;
  email: string;
  name: string | null;
  role: Role;
  createdAt: Date;
};

export type Session = { user: AppUser; expiresAt: Date };

/** `refused`: a password sign-in that did not match, whether the email is unknown, has no password, or the password is wrong. */
export type AuthErrorCode = "invalid_email" | "rate_limited" | "refused" | "unavailable";

export type AuthResult = { ok: true; redirect?: string } | { ok: false; code: AuthErrorCode };

/**
 * What setting the session user's password did. `set`: they had none. `changed`: the current password was given and right. `reset`: none was given, inside the reset window after a sign-in. A change or reset signs out every other session of the user.
 */
export type PasswordSetResult =
  | { ok: true; outcome: "set" | "changed" | "reset" }
  | {
      ok: false;
      code:
        | "current_password_required"
        | "wrong_password"
        | "invalid_password"
        | "unauthenticated"
        | "rate_limited"
        | "unavailable";
    };

export interface AuthProvider {
  /** Where sign-in budgets are counted; `createAuth` falls back to an in-process store when unset. */
  limiter?: RateLimitStore;
  /** Serves the provider's routes: `app/api/auth/[...all]/route.ts`. */
  handler(req: Request): Promise<Response>;
  /** The session the request's cookies carry, or null. `Session.user` is an `app_user` row. */
  getSession(headers: Headers): Promise<Session | null>;
  signIn: {
    /** Sends a sign-in link to an added user; answers the same for an address nobody added. */
    magicLink(email: string, next: string): Promise<AuthResult>;
    /** Starts an OAuth sign-in; `redirect` is the provider's URL. Never creates a user. */
    oauth(providerId: string, next: string): Promise<AuthResult>;
  };
  signOut(headers: Headers): Promise<void>;
  /** Passwords, when the provider keeps them; absent, `StackAuth` answers `unavailable`. In-process only: no budget of its own, `StackAuth` spends them. */
  password?: {
    /** Signs in and sets the session cookie (in a server action). `refused` alike for an unknown email, no password or a wrong one. */
    signIn(email: string, password: string, headers: Headers): Promise<"signed_in" | "refused">;
    has(userId: string): Promise<boolean>;
    /** For the session `headers` carry; `resetWindowMs` is how long after a sign-in no current password is needed. */
    set(input: {
      headers: Headers;
      currentPassword?: string;
      newPassword: string;
      resetWindowMs: number;
    }): Promise<PasswordSetResult>;
  };
  /** For adapters that need a verifier step in the proxy. */
  proxy?(req: Request): Promise<Response | null>;
  /** Invite-only user management: sign-in never creates a user, an admin adds them here. */
  users: {
    add(email: string, role?: Role): Promise<AppUser>;
    remove(userId: string): Promise<void>;
    setRole(userId: string, role: Role): Promise<void>;
    list(): Promise<AppUser[]>;
  };
}
