// The settings this app gives the stack packages its package.json lists: the `stack` CLI finds the packages there, and `stack sync` writes their marked blocks into AGENTS.md, CLAUDE.md, .gitignore, .env.example and .vercelignore, and what the running app reads of these settings into src/stack/settings.ts. Run it after a change here. Scaffolded once; the app's own from then on.
import { coreSettings, defineStack } from "@wwchen/stack";
import { authSettings } from "@wwchen/stack-auth/stack";

export default defineStack({
  settings: [
    // Other origins this app's pages load from, by kind, as in `images: ["https://images.example.com"]`. A production build refuses every origin that is not here; `pnpm dev` does not.
    coreSettings({ allowedOrigins: {} }),
    authSettings({ auth: () => import("./src/lib/auth.ts").then((m) => m.auth) }),
  ],
});
