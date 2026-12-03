// Passes every table authTables() returns, so the provider gets rate_limit too.
import { createAuth } from "@wwchen/stack/auth";
import { authTables, betterAuthProvider } from "@wwchen/stack/auth/better-auth";
import { db } from "./db.ts";
import { env } from "./env.ts";
import { mailer } from "./mail.ts";

export const auth = createAuth({
  provider: betterAuthProvider({
    db,
    tables: authTables(),
    baseURL: env.APP_URL,
    secret: env.BETTER_AUTH_SECRET,
    mailer,
  }),
});
