// Spreads every table authTables() returns into the provider's tables, rate_limit included.
import { createAuth } from "@wwchen/stack/auth";
import { authTables, betterAuthProvider } from "@wwchen/stack/auth/better-auth";
import { db } from "./db.ts";
import { env } from "./env.ts";
import { mailer } from "./mail.ts";

const tables = authTables({ userTable: "user" });

export const auth = createAuth({
  provider: betterAuthProvider({
    db,
    tables: { ...tables },
    baseURL: env.APP_URL,
    secret: env.BETTER_AUTH_SECRET,
    mailer,
  }),
});
