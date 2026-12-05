import { createConnections } from "@wwchen/stack-connections";
import { connection } from "@/db/schema";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { calendar } from "@/lib/providers/calendar";

/** Connected accounts, called back at a path of the app's own. */
export const connections = createConnections({
  db,
  table: connection,
  providers: [calendar],
  secret: env.CRON_SECRET,
  encryptionKey: env.TOKEN_ENCRYPTION_KEY,
  baseURL: env.APP_URL,
  callbackPath: (id) => `/api/accounts/${id}/callback`,
});
