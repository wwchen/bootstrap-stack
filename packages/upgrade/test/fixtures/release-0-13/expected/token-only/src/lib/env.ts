import { defineEnv } from "@wwchen/stack/env";
import { fragments } from "../stack/env.ts";

export const env = defineEnv({
  fragments,
  schema: {},
  productionRequired: ["TOKEN_ENCRYPTION_KEY"],
});
