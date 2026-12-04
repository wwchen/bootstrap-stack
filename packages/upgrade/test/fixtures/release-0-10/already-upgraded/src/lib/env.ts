// The fragments first, its own fields after.
import { connectionsEnv } from "@wwchen/stack/connections/env";
import { defineEnv } from "@wwchen/stack/env";
import { z } from "zod";
import { fragments } from "../stack/env.ts";

export const env = defineEnv({
  fragments: [...fragments, connectionsEnv],
  schema: {
    FEED_URL: z.url(),
  },
  productionRequired: ["FEED_URL"],
  groups: { feed: ["FEED_URL"] },
});
