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

export type AuthErrorCode = "invalid_email" | "rate_limited" | "unavailable";

export type AuthResult = { ok: true; redirect?: string } | { ok: false; code: AuthErrorCode };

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
