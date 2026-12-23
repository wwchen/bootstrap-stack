// Owned by @wwchen/stack-auth: `stack sync` writes this file.
//
// The `assume` settings of `stack.config.ts`'s `authSettings`, resolved over the defaults: who may view the app as a user, impersonate someone, and sign in without mail, in each environment. `src/lib/auth.ts` passes them to `createAuth`. Imported by the CLI with Node's type stripping: no `@/` imports.
import type { AssumeConfig } from "@wwchen/stack-auth";

export const assume: AssumeConfig = {
  viewAsUser: { production: true, preview: true, development: true },
  impersonate: { production: false, preview: "act", development: "act" },
  signInWithoutMail: { preview: "secret", development: true },
};
