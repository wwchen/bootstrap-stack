// The app's one auth object. Imported by the CLI (`stack user:create`, through `stack.config.ts`'s `authSettings` loader) with Node's type stripping: relative `.ts` imports only.
import { createAuth } from "@wwchen/stack-auth";
import { betterAuthProvider } from "@wwchen/stack-auth/better-auth";
import { account, appUser, assumeEvent, session, verification } from "../db/schema.ts";
import { authConfig } from "../stack/settings.ts";
import { db } from "./db.ts";
import { env } from "./env.ts";
import { mailer } from "./mail.ts";

export const auth = createAuth({
  provider: betterAuthProvider({
    db,
    tables: { appUser, session, account, verification, assumeEvent },
    baseURL: env.APP_URL,
    secret: env.BETTER_AUTH_SECRET,
    mailer,
  }),
  // `stack.config.ts`'s settings for sign-in, which `stack sync` writes to `../stack/settings.ts`: the sign-in page's address, the pages anyone may see, and who may view the app as a user, impersonate someone and sign in without mail.
  config: authConfig,
});
