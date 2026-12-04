// The app's one validated config. Imported by the CLI with Node's type stripping, so imports here are relative and carry `.ts` (no `@/`).
import { defineEnv } from "@wwchen/stack/env";
import { fragments } from "../stack/env.ts";

/**
 * Each composed package's variables (the generated `fragments`) plus this app's own. Add a variable to `schema` (and `.env.example`, outside the stack's blocks); add it to `productionRequired` if production cannot run without it.
 */
export const env = defineEnv({
  fragments,
  schema: {},
});
