// The packages this app composes, for the `stack` CLI: their commands, build steps and doctor checks, and the marked blocks `stack sync-blocks` writes into AGENTS.md, CLAUDE.md, .gitignore and .env.example. Scaffolded once; the app's own from then on.
import { defineStack } from "@wwchen/stack";
import { authCommands } from "@wwchen/stack-auth/stack";
import { infra } from "@wwchen/stack-infra/stack";
import { notify } from "@wwchen/stack-notify/stack";

export default defineStack({
  packages: [
    infra(),
    notify(),
    authCommands({ auth: () => import("./src/lib/auth.ts").then((m) => m.auth) }),
  ],
});
