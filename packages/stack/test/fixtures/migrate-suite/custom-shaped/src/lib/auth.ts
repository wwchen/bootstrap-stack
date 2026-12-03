// Passes the auth tables under the app's own names.
import { createAuth } from "@wwchen/stack/auth";
import { betterAuthProvider } from "@wwchen/stack/auth/better-auth";
import { account, session, user, verification } from "../db/schema.ts";
import { db } from "./db.ts";
import { env } from "./env.ts";
import { mailer } from "./mail.ts";

export const auth = createAuth({
  provider: betterAuthProvider({
    db,
    tables: { appUser: user, session, account, verification },
    baseURL: env.APP_URL,
    secret: env.BETTER_AUTH_SECRET,
    mailer,
  }),
});
