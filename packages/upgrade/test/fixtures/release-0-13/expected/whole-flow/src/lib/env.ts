import { defineEnv } from "@wwchen/stack/env";
import { z } from "zod";
import { fragments } from "../stack/env.ts";

export const env = defineEnv({
  fragments,
  schema: {
    CALENDAR_CLIENT_ID: z.string().optional(),
    CALENDAR_CLIENT_SECRET: z.string().optional(),
  },
});
