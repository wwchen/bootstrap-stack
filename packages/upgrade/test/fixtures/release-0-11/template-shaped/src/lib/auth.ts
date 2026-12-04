// The app's one auth object. Imported by the CLI (`stack user:create`, through `stack.config.ts`'s `authCommands` loader) with Node's type stripping: relative `.ts` imports only.
import { createAuth } from "@wwchen/stack-auth";
import { betterAuthProvider } from "@wwchen/stack-auth/better-auth";
import { account, appUser, session, verification } from "../db/schema.ts";
import { db } from "./db.ts";
import { env } from "./env.ts";
import { mailer } from "./mail.ts";

export const auth = createAuth({
  provider: betterAuthProvider({
    db,
    tables: { appUser, session, account, verification },
    baseURL: env.APP_URL,
    secret: env.BETTER_AUTH_SECRET,
    mailer,
  }),
});
