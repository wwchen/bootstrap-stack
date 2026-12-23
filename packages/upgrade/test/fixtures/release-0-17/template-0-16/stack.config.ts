// The settings this app gives the stack packages its package.json lists: the `stack` CLI finds the packages there, and `stack sync` writes their marked blocks into AGENTS.md, CLAUDE.md, .gitignore and .env.example. Scaffolded once; the app's own from then on.
import { defineStack } from "@wwchen/stack";
import { authSettings } from "@wwchen/stack-auth/stack";

export default defineStack({
  settings: [
    authSettings({
      auth: () => import("./src/lib/auth.ts").then((m) => m.auth),
      publicPaths: ["/", "/about"],
      assume: { impersonate: { production: false } },
    }),
  ],
});
