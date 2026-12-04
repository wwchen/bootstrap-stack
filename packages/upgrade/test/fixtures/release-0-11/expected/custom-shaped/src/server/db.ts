import { createDb, isLoopbackUrl } from "@wwchen/stack-db";
import { env } from "../env.ts";

export const { db } = createDb({
  url: env.DATABASE_URL,
  schema: {},
  pglite: isLoopbackUrl(env.DATABASE_URL),
});
