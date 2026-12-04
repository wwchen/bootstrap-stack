// The fragments first, its own fields after.
import { connectionsEnv } from "@wwchen/stack/connections/env";
import { dbEnv } from "@wwchen/stack/db/env";
import { coreEnv, defineEnv } from "@wwchen/stack/env";
import { authEnv } from "@wwchen/stack-auth/env";
import { notifyEnv } from "@wwchen/stack-notify";
import { z } from "zod";

export const env = defineEnv({
  fragments: [coreEnv, dbEnv, connectionsEnv, authEnv, notifyEnv],
  schema: {
    FEED_URL: z.url(),
  },
  productionRequired: ["FEED_URL"],
  groups: { feed: ["FEED_URL"] },
});
