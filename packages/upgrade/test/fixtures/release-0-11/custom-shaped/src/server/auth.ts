import { createAuth } from "@wwchen/stack-auth";
import { betterAuthProvider } from "@wwchen/stack-auth/better-auth";
import { env } from "../env.ts";
import { db } from "./db.ts";

export const auth = createAuth({
  provider: betterAuthProvider({
    db,
    tables: {},
    baseURL: env.APP_URL,
    secret: env.BETTER_AUTH_SECRET,
  }),
});
