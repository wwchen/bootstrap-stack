import type { Environment, ImpersonateMode } from "./assume/config.ts";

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

/**
 * Who is really behind an acting session, and how they act. `realUser`: the signed-in admin, with their stored role. `view_as_user`: the admin sees the app as a user. `see` or `act`: the admin is `impersonating` someone, and either only reads or also changes; the mode is this environment's setting, read at each request.
 */
export type Acting =
  | { mode: "view_as_user"; realUser: AppUser }
  | { mode: ImpersonateMode; realUser: AppUser; impersonating: AppUser };

/** A session's user and times. `createdAt`: when this session signed in, by any method; a password reset without the current one is allowed only shortly after it. */
type SessionTimes = { user: AppUser; createdAt: Date; expiresAt: Date };

/**
 * The effective session. `user` is the person the app shows and judges: the impersonated user, or the admin with role `user` while viewing as a user. `acting` is set only while acting.
 */
export type Session = SessionTimes & { acting?: Acting };

/**
 * The session as the provider reads it: the signed-in (real) user, the session's id, and its acting state as stored. `impersonatingUserId`: whom the real user is impersonating, if anyone. `viewAsUser`: the real user is viewing the app as a user. `createAuth` turns this into the effective session.
 */
export type ProviderSession = SessionTimes & {
  id: string;
  impersonatingUserId: string | null;
  viewAsUser: boolean;
};

/**
 * One record of assuming a role. `actor`: the real user, or null for a sign-in without mail, which has none. `target`: who is impersonated or signed in as, null for viewing as a user. `mode`: the impersonation's mode, `view_as_user`, or null for a sign-in without mail.
 */
export type AssumeEventInput = {
  sessionId: string | null;
  actor: AppUser | null;
  target: AppUser | null;
  kind: "impersonate" | "view_as_user" | "sign_in_without_mail";
  mode: ImpersonateMode | "view_as_user" | null;
  environment: Environment;
  clientAddress: string | null;
};

/** `refused`: a password sign-in that did not match, whether the email is unknown, has no password, or the password is wrong. */
export type AuthErrorCode = "invalid_email" | "refused" | "unavailable";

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
        | "unavailable";
    };

export interface AuthProvider {
  /** Serves the provider's routes: `app/api/auth/[...all]/route.ts`. */
  handler(req: Request): Promise<Response>;
  /** The session the request's cookies carry, or null. `Session.user` is the real user's `app_user` row; the acting state is returned as stored. */
  getSession(headers: Headers): Promise<ProviderSession | null>;
  /** Each starts a sign-in that lands on `next`, or on `refusedAt` when it is refused later, as a link opened twice is: a path and query, to which the provider adds its `error`. */
  signIn: {
    /** Sends a sign-in link to a user, and with sign-up open to an address with no account within the caps; answers the same for every address, mailed or not. */
    magicLink(email: string, next: string, refusedAt: string): Promise<AuthResult>;
    /** Starts an OAuth sign-in; `redirect` is the provider's URL. Creates a user only with sign-up open, for an address the provider reports verified. */
    oauth(providerId: string, next: string, refusedAt: string): Promise<AuthResult>;
    /** The sign-in link `magicLink` would mail to a user, handed back and never mailed; null for an invalid or unknown email, whether or not sign-up is open. Counts nothing. Whether it may be used is the caller's decision. */
    linkWithoutMail(email: string, next: string, refusedAt: string): Promise<string | null>;
  };
  signOut(headers: Headers): Promise<void>;
  /** Passwords, when the provider keeps them; absent, `StackAuth` answers `unavailable`. In-process only, through `StackAuth`. */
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
  /** Present exactly when sign-up is open. `paused`: whether the day's cap on sign-in mails is reached, so an address with no account gets no link until the next UTC day. */
  signUp?: { paused(): Promise<boolean> };
  /** For adapters that need a verifier step in the proxy. */
  proxy?(req: Request): Promise<Response | null>;
  /** The acting state, the lookups it needs, and the record of assuming a role. In-process only: nothing over HTTP sets the acting state. */
  assume: {
    /** Writes the acting state of session `sessionId`. */
    setState(
      sessionId: string,
      state: { impersonatingUserId: string | null; viewAsUser: boolean },
    ): Promise<void>;
    userById(id: string): Promise<AppUser | null>;
    /** By the normalised email. */
    userByEmail(email: string): Promise<AppUser | null>;
    record(event: AssumeEventInput): Promise<void>;
    /** Ends the records of session `sessionId` still open; one already ended keeps its end. */
    endRecords(sessionId: string): Promise<void>;
  };
  /** User management. Invite-only, an admin adds every user here; with sign-up open, opening an emailed link or a verified provider sign-in also creates one (role `user`). */
  users: {
    add(email: string, role?: Role): Promise<AppUser>;
    remove(userId: string): Promise<void>;
    setRole(userId: string, role: Role): Promise<void>;
    list(): Promise<AppUser[]>;
  };
}
