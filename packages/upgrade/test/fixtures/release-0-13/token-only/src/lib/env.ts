import { connectionsEnv } from "@wwchen/stack/connections/env";
import { defineEnv } from "@wwchen/stack/env";
import { fragments } from "../stack/env.ts";

export const env = defineEnv({
  fragments: [...fragments, connectionsEnv],
  schema: {},
  productionRequired: ["TOKEN_ENCRYPTION_KEY"],
});
