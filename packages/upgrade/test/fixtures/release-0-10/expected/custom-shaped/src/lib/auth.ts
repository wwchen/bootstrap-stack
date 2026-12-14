import { createAuth } from "@wwchen/stack-auth";
import { betterAuthProvider } from "@wwchen/stack-auth/better-auth";
import { assume } from "./assume.ts";
import { db } from "./db.ts";
import { env } from "./env.ts";

export const auth = createAuth({
  provider: betterAuthProvider({ db, baseURL: env.APP_URL, secret: env.BETTER_AUTH_SECRET }),
  // Who may view the app as a user, impersonate someone and sign in without mail: `stack.config.ts`'s settings, which `stack sync` writes to `./assume.ts`.
  assume,
});
