// Its own fields first, the stack's after.
import { defineEnv, stackEnvSchema, stackGroups, stackProductionRequired } from "@wwchen/stack/env";
import { z } from "zod";

export const env = defineEnv({
  schema: {
    FEED_URL: z.url(),
    EMAIL_FROM: z.string().min(3),
    ...stackEnvSchema,
  },
  productionRequired: ["FEED_URL", ...stackProductionRequired],
  groups: { ...stackGroups, feed: ["FEED_URL"] },
});
