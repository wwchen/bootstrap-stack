// The app's one validated config. Imported by the CLI with Node's type stripping, so imports here are relative and carry `.ts` (no `@/`).

import { coreEnv, defineEnv } from "@wwchen/stack/env";
import { authEnv } from "@wwchen/stack-auth/env";
import { dbEnv } from "@wwchen/stack-db/env";
import { notifyEnv } from "@wwchen/stack-notify";
import { z } from "zod";

/**
 * Each package's variables (its fragment) plus this app's. Add a variable to `schema` (and `.env.example`, outside the stack's blocks); add it to `productionRequired` if production cannot run without it.
 */
export const env = defineEnv({
  fragments: [coreEnv, dbEnv, authEnv, notifyEnv],
  schema: {
    // Opt-ins for local tooling that deliberately points at a remote database (see `db.ts`).
    ALLOW_REMOTE_DATABASE: z.string().optional(),
    ENV_FILE: z.string().optional(),
  },
});
