import { createAuth } from "@wwchen/stack-auth";
import { betterAuthProvider } from "@wwchen/stack-auth/better-auth";
import { env } from "../env.ts";
import { authConfig } from "../stack/settings.ts";
import { db } from "./db.ts";

export const auth = createAuth({
  provider: betterAuthProvider({
    db,
    tables: {},
    baseURL: env.APP_URL,
    secret: env.BETTER_AUTH_SECRET,
  }),
  // `stack.config.ts`'s settings for sign-in, which `stack sync` writes to `../stack/settings.ts`: the sign-in page's address, the pages anyone may see, and who may view the app as a user, impersonate someone and sign in without mail.
  config: authConfig,
});
