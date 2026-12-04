// Sign-in's commands load our auth object from the server folder.
import { defineStack } from "@wwchen/stack";
import { authSettings } from "@wwchen/stack-auth/stack";

export default defineStack({
  settings: [authSettings({ auth: () => import("./src/server/auth.ts").then((m) => m.auth) })],
});
