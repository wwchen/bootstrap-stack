// The fragments first, its own fields after.
import { defineEnv } from "@wwchen/stack/env";
import { z } from "zod";
import { fragments } from "../stack/env.ts";

export const env = defineEnv({
  fragments,
  schema: {
    FEED_URL: z.url(),
  },
  productionRequired: ["FEED_URL"],
  groups: { feed: ["FEED_URL"] },
});
