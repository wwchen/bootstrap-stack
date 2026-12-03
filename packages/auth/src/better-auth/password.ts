import { APIError } from "better-auth/api";
import { normaliseEmail } from "../email.ts";
import type { AuthProvider, PasswordSetResult } from "../types.ts";
import type { BetterAuthInstance } from "./index.ts";

/**
 * Passwords over Better Auth, in-process only: `createAuth` spends the budgets before any of this runs, and Better Auth's own limiter never sees an in-process call. Built only when the provider has `emailAndPassword`.
 */

type Passwords = NonNullable<AuthProvider["password"]>;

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

  /**
   * A change or reset: every other session signed out, then the new password written. In that order, a failure between the two leaves the old password, never a new one beside sessions that should have ended.
   */
  async function replacePassword(userId: string, keepSessionId: string, newPassword: string) {
    const context = await auth.$context;
    const hash = await context.password.hash(newPassword);
    await signOutOthers(userId, keepSessionId);
    await context.internalAdapter.updatePassword(userId, hash);
  }

  /**
   * Two first passwords set at once both pass Better Auth's check and each insert a credential row. Every caller keeps the same one, the earliest, and deletes the rest; true when the kept row holds this caller's password, so only that caller answers `set`.
   */
  async function keepFirstPassword(userId: string, newPassword: string): Promise<boolean> {
    const context = await auth.$context;
    const [kept, ...extra] = (await context.internalAdapter.findAccounts(userId))
      .filter((row) => row.providerId === "credential" && row.password)
      .sort(
        (a, b) =>
          new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime() ||
          a.id.localeCompare(b.id),
      );
    for (const row of extra) await context.internalAdapter.deleteAccount(row.id);
    return Boolean(
      kept?.password &&
        (await context.password.verify({ hash: kept.password, password: newPassword })),
    );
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
        try {
          await auth.api.setPassword({ body: { newPassword }, headers });
        } catch (error) {
          // Another request set the first password since the check above: it is a change now.
          if (error instanceof APIError && error.statusCode === 400) {
            return failed("current_password_required");
          }
          throw error;
        }
        return (await keepFirstPassword(userId, newPassword))
          ? { ok: true, outcome: "set" }
          : failed("current_password_required");
      }

      // An empty field is no current password: the reset window decides. A current password longer than any password can be is wrong, and is never hashed.
      if (currentPassword) {
        const matches =
          currentPassword.length <= maxPasswordLength &&
          (await context.password.verify({ hash: account.password, password: currentPassword }));
        if (!matches) return failed("wrong_password");
        await replacePassword(userId, current.session.id, newPassword);
        return { ok: true, outcome: "changed" };
      }

      // Any sign-in proves the person just now (a magic link proves the inbox), so a fresh session may replace a forgotten password.
      if (Date.now() - new Date(current.session.createdAt).getTime() >= resetWindowMs) {
        return failed("current_password_required");
      }
      await replacePassword(userId, current.session.id, newPassword);
      return { ok: true, outcome: "reset" };
    },
  };
}
