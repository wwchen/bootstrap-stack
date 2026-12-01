// The app's one validated config. Imported by the CLI with Node's type stripping, so imports here
// are relative and carry `.ts` (no `@/`).
import { defineEnv, stackEnvSchema, stackGroups, stackProductionRequired } from "@wwchen/stack/env";
import { z } from "zod";

/**
 * The stack's variables plus this app's. Add a variable to `schema` (and `.env.example`, outside
 * the stack block); add it to `productionRequired` if production cannot run without it.
 */
export const env = defineEnv({
  schema: {
    ...stackEnvSchema,
    // Opt-ins for local tooling that deliberately points at a remote database (see `db.ts`).
    ALLOW_REMOTE_DATABASE: z.string().optional(),
    ENV_FILE: z.string().optional(),
  },
  productionRequired: [...stackProductionRequired],
  groups: { ...stackGroups },
});
