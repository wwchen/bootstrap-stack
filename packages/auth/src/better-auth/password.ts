import { APIError } from "better-auth/api";
import { normaliseEmail } from "../email.ts";
import type { AuthProvider, PasswordSetResult } from "../types.ts";
import type { BetterAuthInstance } from "./index.ts";

/**
 * Passwords over Better Auth, in-process only: `createAuth` spends the budgets before any of this runs, and Better Auth's own limiter never sees an in-process call. Built only when the provider has `emailAndPassword`.
 */

type Passwords = NonNullable<AuthProvider["password"]>;

/** Better Auth's codes for a current password that does not match (a too-long one cannot). */
const WRONG_CURRENT: ReadonlySet<string> = new Set(["INVALID_PASSWORD", "PASSWORD_TOO_LONG"]);

const failed = (code: Extract<PasswordSetResult, { ok: false }>["code"]): PasswordSetResult => ({
  ok: false,
  code,
});

export function betterAuthPasswords(auth: BetterAuthInstance): Passwords {
  /** Deletes every session of the user but `keepSessionId`: the caller stays signed in. */
  async function signOutOthers(userId: string, keepSessionId: string): Promise<void> {
    const { internalAdapter } = await auth.$context;
    const others = (await internalAdapter.listSessions(userId))
      .filter((session) => session.id !== keepSessionId)
      .map((session) => session.token);
    if (others.length > 0) await internalAdapter.deleteSessions(others);
  }

  return {
    // Better Auth hashes the attempt when there is no password to check, and answers the same 401 for all three refusals; every 4xx is `refused` so no other refusal tells them apart either.
    async signIn(email, password, headers) {
      try {
        await auth.api.signInEmail({ body: { email: normaliseEmail(email), password }, headers });
        return "signed_in";
      } catch (error) {
        if (error instanceof APIError && error.statusCode < 500) return "refused";
        throw error;
      }
    },

    async has(userId) {
      const { internalAdapter } = await auth.$context;
      return Boolean((await internalAdapter.findCredentialAccount(userId))?.password);
    },

    async set({ headers, currentPassword, newPassword, resetWindowMs }) {
      const current = await auth.api.getSession({ headers });
      if (!current) return failed("unauthenticated");
      const { id: userId } = current.user;
      const context = await auth.$context;

      const { minPasswordLength, maxPasswordLength } = context.password.config;
      if (newPassword.length < minPasswordLength || newPassword.length > maxPasswordLength) {
        return failed("invalid_password");
      }

      const account = await context.internalAdapter.findCredentialAccount(userId);
      if (!account?.password) {
        await auth.api.setPassword({ body: { newPassword }, headers });
        return { ok: true, outcome: "set" };
      }

      // An empty field is no current password: the reset window decides.
      if (currentPassword) {
        try {
          await auth.api.changePassword({ body: { currentPassword, newPassword }, headers });
        } catch (error) {
          if (error instanceof APIError && WRONG_CURRENT.has(String(error.body?.code))) {
            return failed("wrong_password");
          }
          throw error;
        }
        await signOutOthers(userId, current.session.id);
        return { ok: true, outcome: "changed" };
      }

      // Any sign-in proves the person just now (a magic link proves the inbox), so a fresh session may replace a forgotten password.
      if (Date.now() - new Date(current.session.createdAt).getTime() >= resetWindowMs) {
        return failed("current_password_required");
      }
      // Others first: a failure between the two leaves the old password, never a new one beside sessions that should have ended.
      await signOutOthers(userId, current.session.id);
      await context.internalAdapter.updatePassword(
        userId,
        await context.password.hash(newPassword),
      );
      return { ok: true, outcome: "reset" };
    },
  };
}
