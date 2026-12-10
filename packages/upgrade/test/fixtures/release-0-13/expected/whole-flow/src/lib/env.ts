import { defineEnv } from "@wwchen/stack/env";
import { z } from "zod";
import { fragments } from "../stack/env.ts";

export const env = defineEnv({
  fragments,
  schema: {
    EXAMPLE_CLIENT_ID: z.string().optional(),
    EXAMPLE_CLIENT_SECRET: z.string().optional(),
  },
});
