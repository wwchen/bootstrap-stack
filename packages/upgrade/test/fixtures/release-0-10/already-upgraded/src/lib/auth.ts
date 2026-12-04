import { createAuth } from "@wwchen/stack-auth";
import { betterAuthProvider } from "@wwchen/stack-auth/better-auth";
import { db } from "./db.ts";
import { env } from "./env.ts";

export const auth = createAuth({
  provider: betterAuthProvider({ db, baseURL: env.APP_URL, secret: env.BETTER_AUTH_SECRET }),
});
