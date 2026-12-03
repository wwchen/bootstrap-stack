// The app's one auth object. Imported by the CLI (`stack user:create`) with Node's type stripping: relative `.ts` imports only.
import { createAuth } from "@wwchen/stack-auth";
import { betterAuthProvider } from "@wwchen/stack-auth/better-auth";
import { account, appUser, rateLimit, session, verification } from "../db/schema.ts";
import { db } from "./db.ts";
import { env } from "./env.ts";
import { mailer } from "./mail.ts";

export const auth = createAuth({
  provider: betterAuthProvider({
    db,
    tables: { appUser, session, account, verification, rateLimit },
    baseURL: env.APP_URL,
    secret: env.BETTER_AUTH_SECRET,
    mailer,
    // Better Auth's own per-caller limits, off outside production so local runs are not throttled.
    rateLimit: env.NODE_ENV === "production",
  }),
  // The sign-in budget per client address per hour; unlimited outside production.
  rateLimitPerHour: env.NODE_ENV === "production" ? env.AUTH_RATE_LIMIT_PER_HOUR : Infinity,
  trustedProxyHops: env.TRUSTED_PROXY_HOPS,
});
