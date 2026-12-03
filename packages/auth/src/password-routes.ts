/**
 * Better Auth's password routes, relative to its base path. None is served over HTTP, whether or not the app keeps passwords: each would be a second door with its own budget, multiplying the guesses an attacker gets. An app reaches them in-process through `StackAuth.signInWithPassword` and `StackAuth.password`.
 *
 * Better Auth's `disabledPaths` matches a request's path exactly, with no parameter syntax, so `/reset-password/:token` never matches a real link there: `createAuth`'s handler, which refuses the path and everything under it, is what covers it.
 */
export const PASSWORD_ROUTES: readonly string[] = [
  "/sign-in/email",
  "/sign-up/email",
  "/change-password",
  "/verify-password",
  "/request-password-reset",
  "/reset-password",
  "/reset-password/:token",
  "/verify-email",
];
